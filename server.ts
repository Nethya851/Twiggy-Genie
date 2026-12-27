import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction, type RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { handleMcpRequest } from './server/mcp.ts';
import { store } from './server/store.ts';
import { extractBearerToken } from './server/security.ts';
import { runGenieTurn } from './server/genie.ts';
import { runBatchEval, runSingleIntentEval } from './server/eval.ts';
import { executeTool } from './server/tools.ts';
import { MCP_TOOL_NAMES, type McpToolName, type SafeUser } from './server/types.ts';

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}

interface AuthedRequest extends Request {
  user?: SafeUser;
}

const PORT = Number(process.env.PORT ?? 3000);
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', asyncHandler(async (_req, res) => {
  const summary = await store.getDatasetSummary();
  res.json({
    ok: true,
    service: 'twiggy-genie',
    storageMode: summary.storageMode,
    databaseConfigured: summary.databaseConfigured,
    databaseStatus: summary.databaseStatus,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
}));

// Remote Streamable HTTP MCP Endpoint (official @modelcontextprotocol/sdk)
app.all('/mcp', asyncHandler(async (req, res) => {
  await handleMcpRequest(req, res);
}));

const requireAuth: RequestHandler = asyncHandler(async (req, res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const auth = await store.authenticateBearer(token);
  if (!auth) {
    res.status(401).json({ error: 'Invalid or expired bearer token.' });
    return;
  }
  req.user = auth.user;
  next();
});

// Public dataset summary & catalog discovery
app.get('/api/dataset/summary', asyncHandler(async (_req, res) => {
  const summary = await store.getDatasetSummary();
  res.json(summary);
}));

app.get('/api/restaurants', async (req: Request, res: Response) => {
  try {
    const query = typeof req.query.query === 'string' ? req.query.query : undefined;
    const city = typeof req.query.city === 'string' && req.query.city !== 'All' ? req.query.city : undefined;
    const cuisine = typeof req.query.cuisine === 'string' && req.query.cuisine !== 'All' ? req.query.cuisine : undefined;
    const openOnly = req.query.openOnly === 'true';
    const minRating = typeof req.query.minRating === 'string' && req.query.minRating ? Number(req.query.minRating) : undefined;
    const maxPriceBand = typeof req.query.maxPriceBand === 'string' && req.query.maxPriceBand ? Number(req.query.maxPriceBand) : undefined;
    const limit = typeof req.query.limit === 'string' && req.query.limit ? Number(req.query.limit) : 120;

    const result = await store.searchRestaurants({
      query,
      city,
      cuisine,
      openOnly,
      minRating: Number.isFinite(minRating) ? minRating : undefined,
      maxPriceBand: Number.isFinite(maxPriceBand) ? maxPriceBand : undefined,
      limit: Number.isFinite(limit) ? limit : 120,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load restaurants' });
  }
});

app.get('/api/restaurants/:id/menu', async (req: Request, res: Response) => {
  try {
    const dietRaw = typeof req.query.diet === 'string' ? req.query.diet : undefined;
    const diet = dietRaw === 'veg' || dietRaw === 'jain' || dietRaw === 'nonveg' ? dietRaw : undefined;
    const excludeAllergens =
      typeof req.query.excludeAllergens === 'string' && req.query.excludeAllergens.trim()
        ? req.query.excludeAllergens.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    const maxPrice = typeof req.query.maxPrice === 'string' && req.query.maxPrice ? Number(req.query.maxPrice) : undefined;
    const minSpiceLevel =
      typeof req.query.minSpiceLevel === 'string' && req.query.minSpiceLevel !== '' ? Number(req.query.minSpiceLevel) : undefined;
    const maxSpiceLevel =
      typeof req.query.maxSpiceLevel === 'string' && req.query.maxSpiceLevel !== '' ? Number(req.query.maxSpiceLevel) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const menu = await store.getRestaurantMenu({
      restaurantId: String(req.params.id),
      diet,
      excludeAllergens,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
      minSpiceLevel: Number.isFinite(minSpiceLevel) ? minSpiceLevel : undefined,
      maxSpiceLevel: Number.isFinite(maxSpiceLevel) ? maxSpiceLevel : undefined,
      search,
    });
    if (!menu) {
      res.status(404).json({ error: `Restaurant ${req.params.id} was not found.` });
      return;
    }
    res.json(menu);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load menu' });
  }
});

app.get('/api/dishes', async (req: Request, res: Response) => {
  try {
    const query = typeof req.query.query === 'string' ? req.query.query : undefined;
    const city = typeof req.query.city === 'string' && req.query.city !== 'All' ? req.query.city : undefined;
    const dietRaw = typeof req.query.diet === 'string' ? req.query.diet : undefined;
    const diet = dietRaw === 'veg' || dietRaw === 'jain' || dietRaw === 'nonveg' ? dietRaw : undefined;
    const excludeAllergens =
      typeof req.query.excludeAllergens === 'string' && req.query.excludeAllergens.trim()
        ? req.query.excludeAllergens.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    const maxPrice = typeof req.query.maxPrice === 'string' && req.query.maxPrice ? Number(req.query.maxPrice) : undefined;
    const minSpiceLevel =
      typeof req.query.minSpiceLevel === 'string' && req.query.minSpiceLevel !== '' ? Number(req.query.minSpiceLevel) : undefined;
    const maxEtaMinutes =
      typeof req.query.maxEtaMinutes === 'string' && req.query.maxEtaMinutes ? Number(req.query.maxEtaMinutes) : undefined;
    const openOnly = req.query.openOnly === 'false' ? false : true;
    const limit = typeof req.query.limit === 'string' && req.query.limit ? Number(req.query.limit) : 40;

    const dishes = await store.searchDishes({
      query,
      city,
      diet,
      excludeAllergens,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
      minSpiceLevel: Number.isFinite(minSpiceLevel) ? minSpiceLevel : undefined,
      maxEtaMinutes: Number.isFinite(maxEtaMinutes) ? maxEtaMinutes : undefined,
      openOnly,
      limit: Number.isFinite(limit) ? limit : 40,
    });
    res.json({ count: dishes.length, dishes });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to search dishes' });
  }
});

// Auth routes
const signupSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(6).max(128),
  diet: z.enum(['veg', 'jain', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().optional(),
  defaultAddress: z.string().max(240).optional(),
  budgetCap: z.number().int().positive().nullable().optional(),
});

app.post('/api/auth/signup', async (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup details.', details: parsed.error.flatten() });
    return;
  }
  try {
    const result = await store.registerUser(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Signup failed.' });
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email and password.' });
    return;
  }
  try {
    const result = await store.loginUser(parsed.data.email, parsed.data.password);
    res.json(result);
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Login failed.' });
  }
});

app.post('/api/auth/logout', asyncHandler(async (req, res) => {
  const token = extractBearerToken(req.headers.authorization);
  if (token) await store.revokeSession(token);
  res.json({ ok: true });
}));

app.get('/api/profile', requireAuth, async (req: AuthedRequest, res: Response) => {
  res.json({ user: req.user });
});

const profilePatchSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  diet: z.enum(['veg', 'jain', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().min(2).max(40).optional(),
  defaultAddress: z.string().max(240).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  budgetCap: z.number().int().positive().max(100000).nullable().optional(),
});

app.put('/api/profile', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update.', details: parsed.error.flatten() });
    return;
  }
  try {
    const user = await store.updateUserProfile(req.user!.id, parsed.data);
    res.json({ user });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update profile.' });
  }
});

// Bearer Token management for /mcp
app.get('/api/tokens', requireAuth, asyncHandler(async (req, res) => {
  const tokens = await store.listApiTokens(req.user!.id);
  res.json({ tokens });
}));

app.post('/api/tokens', requireAuth, asyncHandler(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 60) : 'MCP Inspector Token';
  const created = await store.createApiToken(req.user!.id, name);
  res.status(201).json(created);
}));

app.delete('/api/tokens/:id', requireAuth, asyncHandler(async (req, res) => {
  const ok = await store.revokeApiToken(req.user!.id, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Token not found or already revoked.' });
    return;
  }
  res.json({ ok: true });
}));

// Cart routes
app.get('/api/cart', requireAuth, asyncHandler(async (req, res) => {
  const cart = await store.getCart(req.user!.id);
  res.json(cart);
}));

const cartMutationSchema = z.object({
  action: z.enum(['add', 'update', 'remove', 'clear']),
  dishId: z.string().optional(),
  quantity: z.number().int().min(0).max(50).optional(),
  replaceCart: z.boolean().optional(),
});

app.post('/api/cart', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = cartMutationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cart request.', details: parsed.error.flatten() });
    return;
  }
  try {
    const cart = await store.manageCart(
      req.user!.id,
      parsed.data.action,
      parsed.data.dishId,
      parsed.data.quantity,
      parsed.data.replaceCart,
    );
    res.json(cart);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Cart update failed.' });
  }
});

// Order routes
app.post('/api/orders/preview', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const deliveryAddress =
      typeof req.body?.deliveryAddress === 'string' ? req.body.deliveryAddress : undefined;
    const preview = await store.previewOrder(req.user!.id, deliveryAddress);
    res.json(preview);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Preview failed.' });
  }
});

app.post('/api/orders', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const deliveryAddress =
      typeof req.body?.deliveryAddress === 'string' ? req.body.deliveryAddress : undefined;
    const budgetConfirmed = Boolean(req.body?.budgetConfirmed);
    const order = await store.placeOrder(req.user!.id, {
      deliveryAddress,
      budgetConfirmed,
    });
    res.status(201).json({ order });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Order placement failed.';
    const status = msg.startsWith('BUDGET_CONFIRMATION_REQUIRED') ? 409 : 400;
    res.status(status).json({ error: msg });
  }
});

app.get('/api/orders', requireAuth, asyncHandler(async (req, res) => {
  const orders = await store.listOrders(req.user!.id);
  res.json({ orders });
}));

app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : 'Cancelled by user';
    const order = await store.cancelOrder(req.user!.id, String(req.params.id), reason);
    res.json({ order });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Cancel failed.' });
  }
});

app.post('/api/orders/:id/advance', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const order = await store.advanceOrderStatus(req.user!.id, String(req.params.id));
    res.json({ order });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Status update failed.' });
  }
});

// Genie multi-turn conversational ordering
app.get('/api/genie/conversations', requireAuth, asyncHandler(async (req, res) => {
  const conversations = await store.listConversations(req.user!.id);
  res.json({ conversations });
}));

app.get('/api/genie/conversations/:id', requireAuth, asyncHandler(async (req, res) => {
  const messages = await store.getConversationMessages(req.user!.id, String(req.params.id));
  res.json({ messages });
}));

const genieChatSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().min(1).max(1200),
});

app.post('/api/genie/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = genieChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid message.' });
    return;
  }
  try {
    const conv = await store.getOrCreateConversation(req.user!.id, parsed.data.conversationId);
    const history = conv.messages
      .filter((m): m is typeof m & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    await store.appendMessage(req.user!.id, conv.id, 'user', parsed.data.message);
    const turn = await runGenieTurn({
      user: req.user!,
      userMessage: parsed.data.message,
      history,
      source: 'genie_agent',
    });
    const assistantMsg = await store.appendMessage(
      req.user!.id,
      conv.id,
      'assistant',
      turn.reply,
      turn.toolCalls,
    );
    const cart = await store.getCart(req.user!.id);

    res.json({
      conversationId: conv.id,
      message: assistantMsg,
      toolCalls: turn.toolCalls,
      latencyMs: turn.latencyMs,
      estimatedCostUsd: turn.estimatedCostUsd,
      model: turn.model,
      cart,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Genie encountered an error.';
    res.status(502).json({ error: msg });
  }
});

// MCP Inspector metadata & direct bearer-verified test endpoint
app.get('/api/mcp/tools', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    endpoint: '/mcp',
    transport: 'Streamable HTTP (JSON-RPC 2.0)',
    auth: 'Authorization: Bearer <per-user-token>',
    tools: MCP_TOOL_NAMES,
  });
});

app.post('/api/mcp/call', requireAuth, async (req: AuthedRequest, res: Response) => {
  const toolName = String(req.body?.name ?? '') as McpToolName;
  if (!MCP_TOOL_NAMES.includes(toolName)) {
    res.status(400).json({ error: `Unknown MCP tool "${toolName}".` });
    return;
  }
  const startedAt = Date.now();
  try {
    const result = await executeTool(toolName, req.body?.arguments ?? {}, {
      user: req.user!,
      source: 'mcp_tool',
      enforceUserSafetyDefaults: true,
    });
    res.json({
      ok: true,
      tool: toolName,
      durationMs: Date.now() - startedAt,
      result,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      tool: toolName,
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Tool call failed.',
    });
  }
});

// Security audit trail (prompt-injection detections)
app.get('/api/security/audit', asyncHandler(async (_req, res) => {
  const logs = await store.listInjectionAuditLogs(40);
  res.json({ logs });
}));

// Evaluation intents, single-intent live tester, and batch runs
app.get('/api/eval/intents', asyncHandler(async (_req, res) => {
  const intents = await store.listIntents();
  const runs = await store.listEvalRuns();
  res.json({ intents, runs });
}));

app.post('/api/eval/intent/:id', asyncHandler(async (req, res) => {
  const intentId = Number(req.params.id);
  const mode = req.body?.mode === 'live_gemini' ? 'live_gemini' : 'policy_dry_run';
  try {
    const result = await runSingleIntentEval(intentId, mode);
    res.json({ result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Intent evaluation failed.' });
  }
}));

app.post('/api/eval/batch', asyncHandler(async (req, res) => {
  const mode = req.body?.mode === 'live_gemini' ? 'live_gemini' : 'policy_dry_run';
  const limit = Number(req.body?.limit ?? 40);
  try {
    const summary = await runBatchEval({
      limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 40) : 40,
      mode,
    });
    res.json({ run: summary });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Batch evaluation failed.' });
  }
}));

// Global API error handler (prevents Express 4 crashes from unhandled Prisma/async errors)
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    console.error(`[Prisma ${err.code}]`, err.message.split('\n')[0]);
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'A record with that unique value already exists.' });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Requested record was not found.' });
      return;
    }
    if (err.code === 'P2021' || err.code === 'P2022') {
      res.status(503).json({
        error: 'Database schema is not migrated yet. Run npm run db:migrate && npm run db:seed.',
      });
      return;
    }
    res.status(500).json({ error: 'A database request error occurred.' });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error.';
  console.error('[API Error]', message);
  res.status(500).json({ error: message });
});

// Mount Vite in dev or static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/') || req.path === '/mcp') {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Application build missing. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const dbState = process.env.DATABASE_URL ? 'PostgreSQL configured' : 'JSON fallback (DATABASE_URL unset)';
    console.log(`Twiggy Genie server running at http://localhost:${PORT} [${dbState}]`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
