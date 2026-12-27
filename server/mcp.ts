import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { extractBearerToken } from './security.ts';
import { store } from './store.ts';
import { executeTool, toolSchemas } from './tools.ts';
import type { McpToolName, SafeUser } from './types.ts';

function createMcpServerForUser(user: SafeUser): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0',
  });

  const runAndWrap = async (name: McpToolName, args: unknown) => {
    try {
      const result = await executeTool(name, args, {
        user,
        source: 'mcp_tool',
        enforceUserSafetyDefaults: true,
      });
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ error: message }),
          },
        ],
      };
    }
  };

  server.registerTool(
    'search_restaurants',
    {
      description:
        'Search Twiggy Genie restaurants by city, cuisine, name, or ID (e.g. R001). Returns closest options if an exact name does not exist.',
      inputSchema: toolSchemas.search_restaurants.shape,
    },
    (args) => runAndWrap('search_restaurants', args),
  );
  server.registerTool(
    'get_restaurant_menu',
    {
      description:
        'Fetch the menu for an official restaurant ID (e.g. R001), automatically enforcing the user dietary profile and allergen exclusions.',
      inputSchema: toolSchemas.get_restaurant_menu.shape,
    },
    (args) => runAndWrap('get_restaurant_menu', args),
  );
  server.registerTool(
    'search_dishes',
    {
      description:
        'Search across all 3,000 official dishes with diet, allergen, spice level (0-5), price (INR), and delivery ETA filters.',
      inputSchema: toolSchemas.search_dishes.shape,
    },
    (args) => runAndWrap('search_dishes', args),
  );
  server.registerTool(
    'manage_cart',
    {
      description:
        'View, add, update, remove, or clear items in the single-restaurant shopping cart using official dish IDs (e.g. D0001).',
      inputSchema: toolSchemas.manage_cart.shape,
    },
    (args) => runAndWrap('manage_cart', args),
  );
  server.registerTool(
    'preview_order',
    {
      description:
        'Preview itemized subtotal, GST tax, delivery fee, ETA, safety checks, and >₹2,000 confirmation gate.',
      inputSchema: toolSchemas.preview_order.shape,
    },
    (args) => runAndWrap('preview_order', args),
  );
  server.registerTool(
    'place_order',
    {
      description:
        'Place the active cart order. Blocked for closed restaurants, allergen conflicts, or orders above ₹2,000 without budgetConfirmed=true.',
      inputSchema: toolSchemas.place_order.shape,
    },
    (args) => runAndWrap('place_order', args),
  );
  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel an active order by orderId or TWG-XXXXXX order code.',
      inputSchema: toolSchemas.cancel_order.shape,
    },
    (args) => runAndWrap('cancel_order', args),
  );
  server.registerTool(
    'get_order_status',
    {
      description:
        'Check the status and event timeline of a specific order, or list recent orders for the authenticated user.',
      inputSchema: toolSchemas.get_order_status.shape,
    },
    (args) => runAndWrap('get_order_status', args),
  );

  return server;
}

export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const rawToken = extractBearerToken(req.headers.authorization);
  if (!rawToken) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: provide a valid per-user Authorization: Bearer token.',
      },
      id: null,
    });
    return;
  }

  const auth = await store.authenticateBearer(rawToken);
  if (!auth) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: bearer token is invalid or revoked.',
      },
      id: null,
    });
    return;
  }

  // Stateless per-request Streamable HTTP transport — free-tier & serverless safe, zero cross-user leakage
  const server = createMcpServerForUser(auth.user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      const message = err instanceof Error ? err.message : 'MCP transport error';
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message, requestId: randomUUID() },
        id: null,
      });
    }
  }
}
