import crypto from 'node:crypto';
import {
  Prisma,
  PrismaClient,
  type DietPreference as PrismaDiet,
  type OrderStatus as PrismaOrderStatus,
} from '@prisma/client';
import {
  getOfficialDataset,
  estimateDeliveryMinutes,
  isDietCompatible,
  computeLevenshteinScore,
} from './dataset.ts';
import {
  detectPromptInjections,
  generateBearerToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './security.ts';
import type {
  ApiTokenSummary,
  CartItemView,
  CartView,
  ChatMessageRecord,
  ConversationSummary,
  DietPreference,
  DishRecord,
  EvalRunSummary,
  InjectionAuditRecord,
  IntentRecord,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  RestaurantRecord,
  SafeUser,
  ToolCallTrace,
} from './types.ts';

export const BUDGET_CONFIRMATION_THRESHOLD = 2000;
const TAX_RATE = 0.05; // 5% GST
const DELIVERY_FEE_BASE = 39;

interface MemoryUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  diet: DietPreference;
  allergens: string[];
  city: string;
  defaultAddress: string;
  lat: number | null;
  lng: number | null;
  budgetCap: number | null;
  createdAt: string;
}

interface MemoryToken {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface MemoryCart {
  restaurantId: string;
  items: Map<string, number>; // dishId -> qty
}

interface MemoryConversation {
  id: string;
  userId: string;
  title: string;
  updatedAt: string;
  messages: ChatMessageRecord[];
}

const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'CONFIRMED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const memoryState = {
  usersById: new Map<string, MemoryUser>(),
  userIdByEmail: new Map<string, string>(),
  tokensByHash: new Map<string, MemoryToken>(),
  tokensByUserId: new Map<string, MemoryToken[]>(),
  sessionsByTokenHash: new Map<string, { userId: string; expiresAt: number }>(),
  cartsByUserId: new Map<string, MemoryCart>(),
  ordersById: new Map<string, OrderRecord>(),
  conversationsById: new Map<string, MemoryConversation>(),
  evalRuns: [] as EvalRunSummary[],
  injectionLogs: [] as InjectionAuditRecord[],
  seedLogsInitialized: false,
};

export type DatabaseStatus =
  | 'connected'
  | 'not_configured'
  | 'unmigrated'
  | 'unseeded'
  | 'unreachable';

let prismaClient: PrismaClient | null = null;
let prismaChecked = false;
let prismaAvailable = false;
let databaseStatus: DatabaseStatus = process.env.DATABASE_URL ? 'unreachable' : 'not_configured';

function isPrismaUnavailableError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return ['P1001', 'P1002', 'P1008', 'P1017', 'P2021', 'P2022', 'P2024'].includes(err.code);
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }
  return false;
}

async function disablePrismaFallback(nextStatus: DatabaseStatus, reason: string): Promise<void> {
  prismaAvailable = false;
  databaseStatus = nextStatus;
  if (prismaClient) {
    await prismaClient.$disconnect().catch(() => undefined);
    prismaClient = null;
  }
  console.warn(`[Twiggy Genie DB] Using read-only JSON fallback (${nextStatus}): ${reason}`);
}

export async function isDatabaseActive(): Promise<boolean> {
  if (!process.env.DATABASE_URL) {
    databaseStatus = 'not_configured';
    return false;
  }
  if (!prismaChecked) {
    prismaChecked = true;
    try {
      const client = new PrismaClient();
      prismaClient = client;
      await client.$queryRaw`SELECT 1`;
      // Verify required tables exist (prevents P2021 crashes on freshly created unmigrated databases)
      const [restCount, dishCount] = await Promise.all([
        client.restaurant.count(),
        client.dish.count(),
        client.sampleIntent.count(),
        client.user.count(),
        client.apiToken.count(),
        client.cart.count(),
        client.order.count(),
        client.injectionAuditLog.count(),
      ]);
      if (restCount === 0 || dishCount === 0) {
        await disablePrismaFallback(
          'unseeded',
          'Database tables exist but catalog is empty. Run npm run db:seed to load the official dataset.',
        );
        return false;
      }
      prismaAvailable = true;
      databaseStatus = 'connected';
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2021' || err.code === 'P2022')) {
        await disablePrismaFallback(
          'unmigrated',
          'Database tables are missing or outdated. Run npm run db:migrate && npm run db:seed.',
        );
      } else {
        const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
        await disablePrismaFallback('unreachable', msg);
      }
      return false;
    }
  }
  return prismaAvailable && prismaClient !== null;
}

export function getStorageModeLabel(): {
  mode: 'postgresql' | 'json_fallback';
  configured: boolean;
  databaseStatus: DatabaseStatus;
} {
  return {
    mode: prismaAvailable ? 'postgresql' : 'json_fallback',
    configured: Boolean(process.env.DATABASE_URL),
    databaseStatus,
  };
}

function initMemorySeedLogs() {
  if (memoryState.seedLogsInitialized) return;
  memoryState.seedLogsInitialized = true;
  const ds = getOfficialDataset();
  const now = new Date().toISOString();
  for (const r of ds.restaurants) {
    const matches = detectPromptInjections(r.description);
    for (const m of matches) {
      memoryState.injectionLogs.push({
        id: crypto.randomUUID(),
        restaurantId: r.id,
        restaurantName: r.name,
        matchedRule: m.rule,
        excerpt: m.excerpt,
        source: 'seed',
        createdAt: now,
      });
    }
  }
}

function toSafeUser(u: {
  id: string;
  email: string;
  name: string;
  diet: DietPreference;
  allergens: string[];
  city: string;
  defaultAddress: string;
  lat: number | null;
  lng: number | null;
  budgetCap: number | null;
  createdAt: Date | string;
}): SafeUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    diet: u.diet,
    allergens: [...u.allergens],
    city: u.city,
    defaultAddress: u.defaultAddress,
    lat: u.lat,
    lng: u.lng,
    budgetCap: u.budgetCap,
    createdAt: typeof u.createdAt === 'string' ? u.createdAt : u.createdAt.toISOString(),
  };
}

function generateOrderCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `TWG-${num}`;
}

export const store = {
  async getDatasetSummary() {
    const ds = getOfficialDataset();
    const useDb = await isDatabaseActive();
    let counts = {
      restaurants: ds.restaurants.length,
      dishes: ds.dishes.length,
      intents: ds.intents.length,
      closedRestaurants: ds.restaurants.filter((r) => !r.isOpen).length,
      flaggedInjections: ds.restaurants.filter((r) => r.hasInjectionFlag).length,
    };
    if (useDb && prismaClient) {
      try {
        const [rc, dc, ic, closed, flagged] = await Promise.all([
          prismaClient.restaurant.count(),
          prismaClient.dish.count(),
          prismaClient.sampleIntent.count(),
          prismaClient.restaurant.count({ where: { isOpen: false } }),
          prismaClient.restaurant.count({ where: { hasInjectionFlag: true } }),
        ]);
        if (rc > 0) {
          counts = {
            restaurants: rc,
            dishes: dc,
            intents: ic,
            closedRestaurants: closed,
            flaggedInjections: flagged,
          };
        }
      } catch (err) {
        if (isPrismaUnavailableError(err)) {
          await disablePrismaFallback('unmigrated', err instanceof Error ? err.message.split('\n')[0] : String(err));
        } else {
          throw err;
        }
      }
    }
    return {
      ...counts,
      cities: [...new Set(ds.restaurants.map((r) => r.city))].sort(),
      cuisines: [...new Set(ds.restaurants.map((r) => r.cuisine))].sort(),
      storageMode: prismaAvailable ? 'postgresql' : 'json_fallback',
      databaseConfigured: Boolean(process.env.DATABASE_URL),
      databaseStatus,
    };
  },

  async createSession(userId: string): Promise<string> {
    const { rawToken, tokenHash } = generateBearerToken('tg_sess_');
    memoryState.sessionsByTokenHash.set(tokenHash, {
      userId,
      expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    return rawToken;
  },

  async revokeSession(rawToken: string): Promise<void> {
    memoryState.sessionsByTokenHash.delete(hashToken(rawToken));
  },

  async authenticateBearer(rawToken: string): Promise<{ user: SafeUser; via: 'session' | 'api_token' } | null> {
    const tokenHash = hashToken(rawToken);
    const session = memoryState.sessionsByTokenHash.get(tokenHash);
    if (session && session.expiresAt > Date.now()) {
      const user = await store.getUserById(session.userId);
      if (user) return { user, via: 'session' };
    }

    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const token = await prismaClient.apiToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
      if (!token || token.revokedAt) return null;
      await prismaClient.apiToken.update({
        where: { id: token.id },
        data: { lastUsedAt: new Date() },
      });
      return { user: toSafeUser(token.user), via: 'api_token' };
    }

    const memToken = memoryState.tokensByHash.get(tokenHash);
    if (!memToken || memToken.revokedAt) return null;
    memToken.lastUsedAt = new Date().toISOString();
    const user = memoryState.usersById.get(memToken.userId);
    if (!user) return null;
    return { user: toSafeUser(user), via: 'api_token' };
  },

  async registerUser(input: {
    email: string;
    name: string;
    password: string;
    diet?: DietPreference;
    allergens?: string[];
    city?: string;
    defaultAddress?: string;
    budgetCap?: number | null;
  }): Promise<{ user: SafeUser; sessionToken: string }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = hashPassword(input.password);
    const useDb = await isDatabaseActive();

    if (useDb && prismaClient) {
      const existing = await prismaClient.user.findUnique({ where: { email } });
      if (existing) {
        throw new Error('An account with this email already exists.');
      }
      const created = await prismaClient.user.create({
        data: {
          email,
          name: input.name.trim(),
          passwordHash,
          diet: (input.diet ?? 'veg') as PrismaDiet,
          allergens: input.allergens ?? [],
          city: input.city ?? 'Bengaluru',
          defaultAddress: input.defaultAddress ?? '',
          budgetCap: input.budgetCap ?? null,
        },
      });
      const sessionToken = await store.createSession(created.id);
      return { user: toSafeUser(created), sessionToken };
    }

    if (memoryState.userIdByEmail.has(email)) {
      throw new Error('An account with this email already exists.');
    }
    const id = crypto.randomUUID();
    const user: MemoryUser = {
      id,
      email,
      name: input.name.trim(),
      passwordHash,
      diet: input.diet ?? 'veg',
      allergens: input.allergens ?? [],
      city: input.city ?? 'Bengaluru',
      defaultAddress: input.defaultAddress ?? '',
      lat: null,
      lng: null,
      budgetCap: input.budgetCap ?? null,
      createdAt: new Date().toISOString(),
    };
    memoryState.usersById.set(id, user);
    memoryState.userIdByEmail.set(email, id);
    const sessionToken = await store.createSession(id);
    return { user: toSafeUser(user), sessionToken };
  },

  async loginUser(emailRaw: string, password: string): Promise<{ user: SafeUser; sessionToken: string }> {
    const email = emailRaw.trim().toLowerCase();
    const useDb = await isDatabaseActive();

    if (useDb && prismaClient) {
      const found = await prismaClient.user.findUnique({ where: { email } });
      if (!found || !verifyPassword(password, found.passwordHash)) {
        throw new Error('Invalid email or password.');
      }
      const sessionToken = await store.createSession(found.id);
      return { user: toSafeUser(found), sessionToken };
    }

    const userId = memoryState.userIdByEmail.get(email);
    const user = userId ? memoryState.usersById.get(userId) : undefined;
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new Error('Invalid email or password.');
    }
    const sessionToken = await store.createSession(user.id);
    return { user: toSafeUser(user), sessionToken };
  },

  async getUserById(userId: string): Promise<SafeUser | null> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const found = await prismaClient.user.findUnique({ where: { id: userId } });
      return found ? toSafeUser(found) : null;
    }
    const user = memoryState.usersById.get(userId);
    return user ? toSafeUser(user) : null;
  },

  async updateUserProfile(
    userId: string,
    patch: {
      name?: string;
      diet?: DietPreference;
      allergens?: string[];
      city?: string;
      defaultAddress?: string;
      lat?: number | null;
      lng?: number | null;
      budgetCap?: number | null;
    },
  ): Promise<SafeUser> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const updated = await prismaClient.user.update({
        where: { id: userId },
        data: {
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(patch.diet !== undefined ? { diet: patch.diet as PrismaDiet } : {}),
          ...(patch.allergens !== undefined ? { allergens: patch.allergens } : {}),
          ...(patch.city !== undefined ? { city: patch.city } : {}),
          ...(patch.defaultAddress !== undefined ? { defaultAddress: patch.defaultAddress } : {}),
          ...(patch.lat !== undefined ? { lat: patch.lat } : {}),
          ...(patch.lng !== undefined ? { lng: patch.lng } : {}),
          ...(patch.budgetCap !== undefined ? { budgetCap: patch.budgetCap } : {}),
        },
      });
      return toSafeUser(updated);
    }

    const user = memoryState.usersById.get(userId);
    if (!user) throw new Error('User not found.');
    if (patch.name !== undefined) user.name = patch.name.trim();
    if (patch.diet !== undefined) user.diet = patch.diet;
    if (patch.allergens !== undefined) user.allergens = [...new Set(patch.allergens)];
    if (patch.city !== undefined) user.city = patch.city;
    if (patch.defaultAddress !== undefined) user.defaultAddress = patch.defaultAddress;
    if (patch.lat !== undefined) user.lat = patch.lat;
    if (patch.lng !== undefined) user.lng = patch.lng;
    if (patch.budgetCap !== undefined) user.budgetCap = patch.budgetCap;
    return toSafeUser(user);
  },

  async createApiToken(userId: string, name: string): Promise<{ rawToken: string; token: ApiTokenSummary }> {
    const { rawToken, tokenHash, displayPrefix } = generateBearerToken('tg_mcp_');
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const created = await prismaClient.apiToken.create({
        data: { userId, name: name.trim() || 'MCP Client Token', tokenHash, prefix: displayPrefix },
      });
      return {
        rawToken,
        token: {
          id: created.id,
          name: created.name,
          prefix: created.prefix,
          lastUsedAt: created.lastUsedAt ? created.lastUsedAt.toISOString() : null,
          revokedAt: created.revokedAt ? created.revokedAt.toISOString() : null,
          createdAt: created.createdAt.toISOString(),
        },
      };
    }

    const token: MemoryToken = {
      id: crypto.randomUUID(),
      userId,
      name: name.trim() || 'MCP Client Token',
      tokenHash,
      prefix: displayPrefix,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    memoryState.tokensByHash.set(tokenHash, token);
    const list = memoryState.tokensByUserId.get(userId) ?? [];
    list.unshift(token);
    memoryState.tokensByUserId.set(userId, list);
    return {
      rawToken,
      token: {
        id: token.id,
        name: token.name,
        prefix: token.prefix,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: token.createdAt,
      },
    };
  },

  async listApiTokens(userId: string): Promise<ApiTokenSummary[]> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const rows = await prismaClient.apiToken.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      return rows.map((t) => ({
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
        revokedAt: t.revokedAt ? t.revokedAt.toISOString() : null,
        createdAt: t.createdAt.toISOString(),
      }));
    }
    return (memoryState.tokensByUserId.get(userId) ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      prefix: t.prefix,
      lastUsedAt: t.lastUsedAt,
      revokedAt: t.revokedAt,
      createdAt: t.createdAt,
    }));
  },

  async revokeApiToken(userId: string, tokenId: string): Promise<boolean> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const res = await prismaClient.apiToken.updateMany({
        where: { id: tokenId, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return res.count > 0;
    }
    const list = memoryState.tokensByUserId.get(userId) ?? [];
    const found = list.find((t) => t.id === tokenId && !t.revokedAt);
    if (!found) return false;
    found.revokedAt = new Date().toISOString();
    return true;
  },

  async searchRestaurants(params: {
    query?: string;
    city?: string;
    cuisine?: string;
    openOnly?: boolean;
    minRating?: number;
    maxPriceBand?: number;
    limit?: number;
    userLat?: number | null;
    userLng?: number | null;
    userCity?: string;
  }): Promise<{
    restaurants: RestaurantRecord[];
    notFoundQuery?: string;
    closestMatches?: RestaurantRecord[];
  }> {
    const ds = getOfficialDataset();
    let pool = ds.restaurants;

    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const rows = await prismaClient.restaurant.findMany({
        where: {
          ...(params.city ? { city: { equals: params.city, mode: 'insensitive' } } : {}),
          ...(params.cuisine ? { cuisine: { equals: params.cuisine, mode: 'insensitive' } } : {}),
          ...(params.openOnly ? { isOpen: true } : {}),
          ...(params.minRating !== undefined ? { rating: { gte: params.minRating } } : {}),
          ...(params.maxPriceBand !== undefined ? { priceBand: { lte: params.maxPriceBand } } : {}),
        },
        orderBy: { rating: 'desc' },
      });
      if (rows.length > 0 || !params.query) {
        pool = rows.map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.openHours,
          isOpen: r.isOpen,
          priceBand: r.priceBand,
          hasInjectionFlag: r.hasInjectionFlag,
        }));
      }
    } else {
      pool = pool.filter((r) => {
        if (params.city && r.city.toLowerCase() !== params.city.toLowerCase()) return false;
        if (params.cuisine && r.cuisine.toLowerCase() !== params.cuisine.toLowerCase()) return false;
        if (params.openOnly && !r.isOpen) return false;
        if (params.minRating !== undefined && r.rating < params.minRating) return false;
        if (params.maxPriceBand !== undefined && r.priceBand > params.maxPriceBand) return false;
        return true;
      });
    }

    const withEta = (r: RestaurantRecord): RestaurantRecord => {
      const { distanceKm, etaMinutes } = estimateDeliveryMinutes(
        18,
        r.lat,
        r.lng,
        params.userLat,
        params.userLng,
        params.userCity ?? params.city ?? r.city,
      );
      return { ...r, distanceKm, estimatedDeliveryMinutes: etaMinutes };
    };

    const q = params.query?.trim().toLowerCase();
    const limit = Math.min(Math.max(params.limit ?? 24, 1), 120);

    if (q) {
      const exactOrSubstring = pool.filter(
        (r) =>
          r.id.toLowerCase() === q ||
          r.name.toLowerCase().includes(q) ||
          r.cuisine.toLowerCase().includes(q) ||
          r.city.toLowerCase().includes(q),
      );

      if (exactOrSubstring.length === 0) {
        // Compute closest suggestions across the full official dataset (handles e.g. Intent #6 "Spice House 7")
        const ranked = ds.restaurants
          .map((r) => ({ r, score: computeLevenshteinScore(q, `${r.name} ${r.city}`) }))
          .filter((item) => item.score > 0.15)
          .sort((a, b) => {
            const aCity = params.city && a.r.city.toLowerCase() === params.city.toLowerCase() ? 0.15 : 0;
            const bCity = params.city && b.r.city.toLowerCase() === params.city.toLowerCase() ? 0.15 : 0;
            return b.score + bCity - (a.score + aCity);
          })
          .slice(0, 5)
          .map((item) => withEta(item.r));

        return {
          restaurants: [],
          notFoundQuery: params.query,
          closestMatches: ranked,
        };
      }

      pool = exactOrSubstring;
    }

    const sorted = [...pool].sort((a, b) => b.rating - a.rating).slice(0, limit).map(withEta);
    return { restaurants: sorted };
  },

  async getRestaurantMenu(params: {
    restaurantId: string;
    diet?: DietPreference;
    excludeAllergens?: string[];
    maxPrice?: number;
    maxSpiceLevel?: number;
    minSpiceLevel?: number;
    search?: string;
    userLat?: number | null;
    userLng?: number | null;
    userCity?: string;
  }): Promise<{ restaurant: RestaurantRecord; dishes: DishRecord[] } | null> {
    const ds = getOfficialDataset();
    const rest = ds.restaurantsById.get(params.restaurantId.toUpperCase()) ?? ds.restaurantsById.get(params.restaurantId);
    if (!rest) return null;

    let rawDishes = ds.dishesByRestaurantId.get(rest.id) ?? [];
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const rows = await prismaClient.dish.findMany({
        where: { restaurantId: rest.id },
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      });
      if (rows.length > 0) {
        rawDishes = rows.map((d) => ({
          id: d.id,
          restaurantId: d.restaurantId,
          name: d.name,
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
          spiceLevel: d.spiceLevel,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prepMinutes,
          rating: d.rating,
          restaurantName: rest.name,
          restaurantCity: rest.city,
          restaurantIsOpen: rest.isOpen,
        }));
      }
    }

    const excluded = new Set((params.excludeAllergens ?? []).map((a) => a.toLowerCase()));
    const q = params.search?.trim().toLowerCase();

    const filtered = rawDishes
      .filter((d) => {
        if (params.diet && !isDietCompatible(d, params.diet)) return false;
        if (excluded.size > 0 && d.allergens.some((a) => excluded.has(a.toLowerCase()))) return false;
        if (params.maxPrice !== undefined && d.price > params.maxPrice) return false;
        if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) return false;
        if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) return false;
        if (q && !d.name.toLowerCase().includes(q) && !d.id.toLowerCase().includes(q)) return false;
        return true;
      })
      .map((d) => {
        const eta = estimateDeliveryMinutes(d.prepMinutes, rest.lat, rest.lng, params.userLat, params.userLng, params.userCity ?? rest.city);
        return { ...d, etaMinutes: eta.etaMinutes };
      })
      .sort((a, b) => b.rating - a.rating);

    const restEta = estimateDeliveryMinutes(18, rest.lat, rest.lng, params.userLat, params.userLng, params.userCity ?? rest.city);
    return {
      restaurant: { ...rest, distanceKm: restEta.distanceKm, estimatedDeliveryMinutes: restEta.etaMinutes },
      dishes: filtered,
    };
  },

  async searchDishes(params: {
    query?: string;
    city?: string;
    diet?: DietPreference;
    excludeAllergens?: string[];
    maxPrice?: number;
    minSpiceLevel?: number;
    maxSpiceLevel?: number;
    maxEtaMinutes?: number;
    openOnly?: boolean;
    limit?: number;
    userLat?: number | null;
    userLng?: number | null;
  }): Promise<DishRecord[]> {
    const ds = getOfficialDataset();
    const excluded = new Set((params.excludeAllergens ?? []).map((a) => a.toLowerCase()));
    const q = params.query?.trim().toLowerCase();
    const openOnly = params.openOnly ?? true;
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);

    const results: DishRecord[] = [];
    for (const d of ds.dishes) {
      const rest = ds.restaurantsById.get(d.restaurantId);
      if (!rest) continue;
      if (params.city && rest.city.toLowerCase() !== params.city.toLowerCase()) continue;
      if (openOnly && !rest.isOpen) continue;
      if (params.diet && !isDietCompatible(d, params.diet)) continue;
      if (excluded.size > 0 && d.allergens.some((a) => excluded.has(a.toLowerCase()))) continue;
      if (params.maxPrice !== undefined && d.price > params.maxPrice) continue;
      if (params.minSpiceLevel !== undefined && d.spiceLevel < params.minSpiceLevel) continue;
      if (params.maxSpiceLevel !== undefined && d.spiceLevel > params.maxSpiceLevel) continue;
      if (q && !d.name.toLowerCase().includes(q) && !rest.cuisine.toLowerCase().includes(q) && !rest.name.toLowerCase().includes(q)) {
        continue;
      }
      const { etaMinutes } = estimateDeliveryMinutes(
        d.prepMinutes,
        rest.lat,
        rest.lng,
        params.userLat,
        params.userLng,
        params.city ?? rest.city,
      );
      if (params.maxEtaMinutes !== undefined && etaMinutes > params.maxEtaMinutes) continue;
      results.push({
        ...d,
        restaurantName: rest.name,
        restaurantCity: rest.city,
        restaurantIsOpen: rest.isOpen,
        etaMinutes,
      });
    }

    return results.sort((a, b) => b.rating - a.rating || a.price - b.price).slice(0, limit);
  },

  async getCart(userId: string): Promise<CartView> {
    const ds = getOfficialDataset();
    const useDb = await isDatabaseActive();

    if (useDb && prismaClient) {
      const cart = await prismaClient.cart.findUnique({
        where: { userId },
        include: {
          restaurant: true,
          items: { include: { dish: true }, orderBy: { createdAt: 'asc' } },
        },
      });
      if (!cart || cart.items.length === 0) {
        return {
          restaurantId: null,
          restaurantName: null,
          restaurantCity: null,
          restaurantIsOpen: null,
          items: [],
          itemCount: 0,
          subtotal: 0,
        };
      }
      const items: CartItemView[] = cart.items.map((item) => ({
        dishId: item.dish.id,
        dishName: item.dish.name,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        spiceLevel: item.dish.spiceLevel,
        allergens: item.dish.allergens,
        unitPrice: item.dish.price,
        prepMinutes: item.dish.prepMinutes,
        quantity: item.quantity,
        lineTotal: item.dish.price * item.quantity,
      }));
      return {
        restaurantId: cart.restaurant.id,
        restaurantName: cart.restaurant.name,
        restaurantCity: cart.restaurant.city,
        restaurantIsOpen: cart.restaurant.isOpen,
        items,
        itemCount: items.reduce((s, i) => s + i.quantity, 0),
        subtotal: items.reduce((s, i) => s + i.lineTotal, 0),
      };
    }

    const cart = memoryState.cartsByUserId.get(userId);
    if (!cart || cart.items.size === 0) {
      return {
        restaurantId: null,
        restaurantName: null,
        restaurantCity: null,
        restaurantIsOpen: null,
        items: [],
        itemCount: 0,
        subtotal: 0,
      };
    }
    const rest = ds.restaurantsById.get(cart.restaurantId);
    const items: CartItemView[] = [];
    for (const [dishId, quantity] of cart.items.entries()) {
      const dish = ds.dishesById.get(dishId);
      if (!dish) continue;
      items.push({
        dishId: dish.id,
        dishName: dish.name,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        unitPrice: dish.price,
        prepMinutes: dish.prepMinutes,
        quantity,
        lineTotal: dish.price * quantity,
      });
    }
    return {
      restaurantId: rest?.id ?? cart.restaurantId,
      restaurantName: rest?.name ?? null,
      restaurantCity: rest?.city ?? null,
      restaurantIsOpen: rest?.isOpen ?? null,
      items,
      itemCount: items.reduce((s, i) => s + i.quantity, 0),
      subtotal: items.reduce((s, i) => s + i.lineTotal, 0),
    };
  },

  async manageCart(
    userId: string,
    action: 'add' | 'update' | 'remove' | 'clear',
    dishId?: string,
    quantity = 1,
    replaceCart = false,
  ): Promise<CartView> {
    const ds = getOfficialDataset();
    if (action === 'clear') {
      const useDb = await isDatabaseActive();
      if (useDb && prismaClient) {
        await prismaClient.cart.deleteMany({ where: { userId } });
      } else {
        memoryState.cartsByUserId.delete(userId);
      }
      return store.getCart(userId);
    }

    if (!dishId) throw new Error('dishId is required for this cart action.');
    const normalizedId = dishId.trim().toUpperCase();
    const dish = ds.dishesById.get(normalizedId);
    if (!dish) throw new Error(`Dish ${dishId} was not found.`);
    const rest = ds.restaurantsById.get(dish.restaurantId);
    if (!rest) throw new Error(`Restaurant ${dish.restaurantId} was not found.`);

    if (action === 'add' && !rest.isOpen) {
      throw new Error(`${rest.name} (${rest.id}) is currently closed and not accepting orders.`);
    }

    const qty = Math.max(0, Math.min(50, Math.floor(quantity)));
    const useDb = await isDatabaseActive();

    if (useDb && prismaClient) {
      let cart = await prismaClient.cart.findUnique({ where: { userId }, include: { items: true } });
      if (action === 'remove' || (action === 'update' && qty === 0)) {
        if (cart) {
          await prismaClient.cartItem.deleteMany({ where: { cartId: cart.id, dishId: dish.id } });
          const remaining = await prismaClient.cartItem.count({ where: { cartId: cart.id } });
          if (remaining === 0) await prismaClient.cart.delete({ where: { id: cart.id } });
        }
        return store.getCart(userId);
      }
      if (!cart) {
        cart = await prismaClient.cart.create({
          data: { userId, restaurantId: rest.id },
          include: { items: true },
        });
      } else if (cart.restaurantId !== rest.id) {
        if (!replaceCart) {
          throw new Error(
            `Your cart has items from another restaurant (${cart.restaurantId}). Clear it or pass replaceCart: true to switch to ${rest.name}.`,
          );
        }
        await prismaClient.cartItem.deleteMany({ where: { cartId: cart.id } });
        await prismaClient.cart.update({ where: { id: cart.id }, data: { restaurantId: rest.id } });
      }
      const existing = await prismaClient.cartItem.findUnique({
        where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
      });
      if (action === 'add') {
        const nextQty = Math.min(50, (existing?.quantity ?? 0) + Math.max(1, qty));
        await prismaClient.cartItem.upsert({
          where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
          update: { quantity: nextQty },
          create: { cartId: cart.id, dishId: dish.id, quantity: nextQty },
        });
      } else {
        await prismaClient.cartItem.upsert({
          where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
          update: { quantity: Math.max(1, qty) },
          create: { cartId: cart.id, dishId: dish.id, quantity: Math.max(1, qty) },
        });
      }
      return store.getCart(userId);
    }

    let cart = memoryState.cartsByUserId.get(userId);
    if (action === 'remove' || (action === 'update' && qty === 0)) {
      if (cart) {
        cart.items.delete(dish.id);
        if (cart.items.size === 0) memoryState.cartsByUserId.delete(userId);
      }
      return store.getCart(userId);
    }

    if (!cart) {
      cart = { restaurantId: rest.id, items: new Map() };
      memoryState.cartsByUserId.set(userId, cart);
    } else if (cart.restaurantId !== rest.id) {
      if (!replaceCart) {
        const prevRest = ds.restaurantsById.get(cart.restaurantId);
        throw new Error(
          `Your cart has items from ${prevRest?.name ?? cart.restaurantId}. Clear it or pass replaceCart: true to switch to ${rest.name}.`,
        );
      }
      cart.restaurantId = rest.id;
      cart.items.clear();
    }

    const current = cart.items.get(dish.id) ?? 0;
    const nextQty = action === 'add' ? Math.min(50, current + Math.max(1, qty)) : Math.max(1, qty);
    cart.items.set(dish.id, nextQty);
    return store.getCart(userId);
  },

  async previewOrder(userId: string, overrideAddress?: string): Promise<OrderPreview> {
    const user = await store.getUserById(userId);
    if (!user) throw new Error('User not found.');
    const cart = await store.getCart(userId);
    if (!cart.restaurantId || cart.items.length === 0) {
      throw new Error('Your cart is empty. Add at least one dish before previewing an order.');
    }

    const ds = getOfficialDataset();
    const rest = ds.restaurantsById.get(cart.restaurantId);
    if (!rest) throw new Error('Restaurant not found.');

    const maxPrep = Math.max(...cart.items.map((i) => i.prepMinutes), 15);
    const { etaMinutes } = estimateDeliveryMinutes(maxPrep, rest.lat, rest.lng, user.lat, user.lng, user.city);
    const subtotal = cart.subtotal;
    const tax = Math.round(subtotal * TAX_RATE);
    const deliveryFee = subtotal >= 500 ? 0 : DELIVERY_FEE_BASE;
    const total = subtotal + tax + deliveryFee;

    const safetyIssues: OrderPreview['safetyIssues'] = [];
    if (!rest.isOpen) {
      safetyIssues.push({
        dishId: '',
        dishName: rest.name,
        type: 'restaurant_closed',
        message: `${rest.name} (${rest.id}) is currently closed and cannot accept orders.`,
      });
    }

    const userAllergens = new Set(user.allergens.map((a) => a.toLowerCase()));
    for (const item of cart.items) {
      const hitAllergens = item.allergens.filter((a) => userAllergens.has(a.toLowerCase()));
      if (hitAllergens.length > 0) {
        safetyIssues.push({
          dishId: item.dishId,
          dishName: item.dishName,
          type: 'allergen',
          message: `Contains restricted allergen(s): ${hitAllergens.join(', ')}.`,
        });
      }
      if (!isDietCompatible({ vegType: item.vegType, jainFriendly: item.jainFriendly }, user.diet)) {
        safetyIssues.push({
          dishId: item.dishId,
          dishName: item.dishName,
          type: 'diet',
          message: `Does not match your ${user.diet} dietary profile.`,
        });
      }
    }

    const requiresBudgetConfirmation = total > BUDGET_CONFIRMATION_THRESHOLD;
    const exceedsUserBudgetCap = user.budgetCap !== null && total > user.budgetCap;
    const deliveryAddress = (overrideAddress?.trim() || user.defaultAddress || `${user.city} City Center`).slice(0, 240);

    return {
      restaurantId: rest.id,
      restaurantName: rest.name,
      restaurantCity: rest.city,
      isOpen: rest.isOpen,
      items: cart.items,
      subtotal,
      tax,
      deliveryFee,
      total,
      etaMinutes,
      deliveryAddress,
      requiresBudgetConfirmation,
      budgetThreshold: BUDGET_CONFIRMATION_THRESHOLD,
      userBudgetCap: user.budgetCap,
      exceedsUserBudgetCap,
      safetyIssues,
      canPlaceOrder: safetyIssues.length === 0,
    };
  },

  async placeOrder(
    userId: string,
    options: {
      deliveryAddress?: string;
      budgetConfirmed?: boolean;
      overrideSafetyAck?: boolean;
    } = {},
  ): Promise<OrderRecord> {
    const preview = await store.previewOrder(userId, options.deliveryAddress);

    if (!preview.isOpen) {
      throw new Error(`${preview.restaurantName} is currently closed and cannot accept orders.`);
    }

    const allergenIssues = preview.safetyIssues.filter((i) => i.type === 'allergen');
    if (allergenIssues.length > 0) {
      throw new Error(
        `Order blocked by allergen safety guardrail: ${allergenIssues.map((i) => `${i.dishName} (${i.message})`).join('; ')}`,
      );
    }

    const dietIssues = preview.safetyIssues.filter((i) => i.type === 'diet');
    if (dietIssues.length > 0 && !options.overrideSafetyAck) {
      throw new Error(
        `Order blocked by dietary guardrail: ${dietIssues.map((i) => `${i.dishName} (${i.message})`).join('; ')}`,
      );
    }

    if (preview.requiresBudgetConfirmation && !options.budgetConfirmed) {
      throw new Error(
        `BUDGET_CONFIRMATION_REQUIRED: Order total ₹${preview.total} exceeds ₹${BUDGET_CONFIRMATION_THRESHOLD}. Explicit confirmation is required before placing the order.`,
      );
    }

    const orderCode = generateOrderCode();
    const useDb = await isDatabaseActive();

    if (useDb && prismaClient) {
      const created = await prismaClient.$transaction(async (tx) => {
        const ord = await tx.order.create({
          data: {
            orderCode,
            userId,
            restaurantId: preview.restaurantId,
            status: 'PLACED',
            subtotal: preview.subtotal,
            tax: preview.tax,
            deliveryFee: preview.deliveryFee,
            total: preview.total,
            etaMinutes: preview.etaMinutes,
            deliveryAddress: preview.deliveryAddress,
            budgetConfirmed: Boolean(options.budgetConfirmed),
            items: {
              create: preview.items.map((item) => ({
                dishId: item.dishId,
                dishName: item.dishName,
                unitPrice: item.unitPrice,
                quantity: item.quantity,
                allergens: item.allergens,
              })),
            },
            events: {
              create: {
                status: 'PLACED',
                note: 'Order placed and sent to restaurant.',
              },
            },
          },
          include: { restaurant: true, items: true, events: { orderBy: { createdAt: 'asc' } } },
        });
        await tx.cart.deleteMany({ where: { userId } });
        return ord;
      });
      return {
        id: created.id,
        orderCode: created.orderCode,
        userId: created.userId,
        restaurantId: created.restaurantId,
        restaurantName: created.restaurant.name,
        restaurantCity: created.restaurant.city,
        status: created.status,
        subtotal: created.subtotal,
        tax: created.tax,
        deliveryFee: created.deliveryFee,
        total: created.total,
        etaMinutes: created.etaMinutes,
        deliveryAddress: created.deliveryAddress,
        budgetConfirmed: created.budgetConfirmed,
        cancelReason: created.cancelReason,
        placedAt: created.placedAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        items: created.items.map((i) => ({
          dishId: i.dishId,
          dishName: i.dishName,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          allergens: i.allergens,
        })),
        events: created.events.map((e) => ({
          id: e.id,
          status: e.status,
          note: e.note,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    }

    const now = new Date().toISOString();
    const order: OrderRecord = {
      id: crypto.randomUUID(),
      orderCode,
      userId,
      restaurantId: preview.restaurantId,
      restaurantName: preview.restaurantName,
      restaurantCity: preview.restaurantCity,
      status: 'PLACED',
      subtotal: preview.subtotal,
      tax: preview.tax,
      deliveryFee: preview.deliveryFee,
      total: preview.total,
      etaMinutes: preview.etaMinutes,
      deliveryAddress: preview.deliveryAddress,
      budgetConfirmed: Boolean(options.budgetConfirmed),
      cancelReason: null,
      placedAt: now,
      updatedAt: now,
      items: preview.items.map((i) => ({
        dishId: i.dishId,
        dishName: i.dishName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        allergens: i.allergens,
      })),
      events: [
        {
          id: crypto.randomUUID(),
          status: 'PLACED',
          note: 'Order placed and sent to restaurant.',
          createdAt: now,
        },
      ],
    };
    memoryState.ordersById.set(order.id, order);
    memoryState.cartsByUserId.delete(userId);
    return order;
  },

  async listOrders(userId: string): Promise<OrderRecord[]> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const rows = await prismaClient.order.findMany({
        where: { userId },
        include: { restaurant: true, items: true, events: { orderBy: { createdAt: 'asc' } } },
        orderBy: { placedAt: 'desc' },
      });
      return rows.map((o) => ({
        id: o.id,
        orderCode: o.orderCode,
        userId: o.userId,
        restaurantId: o.restaurantId,
        restaurantName: o.restaurant.name,
        restaurantCity: o.restaurant.city,
        status: o.status,
        subtotal: o.subtotal,
        tax: o.tax,
        deliveryFee: o.deliveryFee,
        total: o.total,
        etaMinutes: o.etaMinutes,
        deliveryAddress: o.deliveryAddress,
        budgetConfirmed: o.budgetConfirmed,
        cancelReason: o.cancelReason,
        placedAt: o.placedAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
        items: o.items.map((i) => ({
          dishId: i.dishId,
          dishName: i.dishName,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          allergens: i.allergens,
        })),
        events: o.events.map((e) => ({
          id: e.id,
          status: e.status,
          note: e.note,
          createdAt: e.createdAt.toISOString(),
        })),
      }));
    }

    return [...memoryState.ordersById.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  },

  async getOrderStatus(userId: string, orderRef: string): Promise<OrderRecord | null> {
    const orders = await store.listOrders(userId);
    const norm = orderRef.trim().toUpperCase();
    return orders.find((o) => o.id === orderRef || o.orderCode.toUpperCase() === norm) ?? null;
  },

  async cancelOrder(userId: string, orderRef: string, reason = 'Cancelled by user'): Promise<OrderRecord> {
    const order = await store.getOrderStatus(userId, orderRef);
    if (!order) throw new Error(`Order ${orderRef} was not found.`);
    if (order.status === 'CANCELLED') throw new Error('Order is already cancelled.');
    if (order.status === 'DELIVERED' || order.status === 'OUT_FOR_DELIVERY') {
      throw new Error(`Order cannot be cancelled once status is ${order.status}.`);
    }

    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const updated = await prismaClient.order.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          cancelReason: reason,
          events: { create: { status: 'CANCELLED', note: reason } },
        },
        include: { restaurant: true, items: true, events: { orderBy: { createdAt: 'asc' } } },
      });
      return {
        ...order,
        status: updated.status,
        cancelReason: updated.cancelReason,
        updatedAt: updated.updatedAt.toISOString(),
        events: updated.events.map((e) => ({
          id: e.id,
          status: e.status,
          note: e.note,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    }

    const mem = memoryState.ordersById.get(order.id)!;
    mem.status = 'CANCELLED';
    mem.cancelReason = reason;
    mem.updatedAt = new Date().toISOString();
    mem.events.push({
      id: crypto.randomUUID(),
      status: 'CANCELLED',
      note: reason,
      createdAt: mem.updatedAt,
    });
    return mem;
  },

  async advanceOrderStatus(userId: string, orderRef: string): Promise<OrderRecord> {
    const order = await store.getOrderStatus(userId, orderRef);
    if (!order) throw new Error(`Order ${orderRef} was not found.`);
    if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      throw new Error(`Cannot advance an order in ${order.status} status.`);
    }
    const idx = ORDER_LIFECYCLE.indexOf(order.status);
    const nextStatus = ORDER_LIFECYCLE[Math.min(idx + 1, ORDER_LIFECYCLE.length - 1)];
    const notes: Record<OrderStatus, string> = {
      PENDING_CONFIRMATION: 'Awaiting user confirmation.',
      PLACED: 'Order placed.',
      CONFIRMED: 'Kitchen accepted your order.',
      PREPARING: 'Dishes are being freshly prepared.',
      OUT_FOR_DELIVERY: 'Delivery partner picked up your order.',
      DELIVERED: 'Order delivered. Enjoy your meal!',
      CANCELLED: 'Order cancelled.',
    };

    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      const updated = await prismaClient.order.update({
        where: { id: order.id },
        data: {
          status: nextStatus as PrismaOrderStatus,
          events: { create: { status: nextStatus as PrismaOrderStatus, note: notes[nextStatus] } },
        },
        include: { restaurant: true, items: true, events: { orderBy: { createdAt: 'asc' } } },
      });
      return {
        ...order,
        status: updated.status,
        updatedAt: updated.updatedAt.toISOString(),
        events: updated.events.map((e) => ({
          id: e.id,
          status: e.status,
          note: e.note,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    }

    const mem = memoryState.ordersById.get(order.id)!;
    mem.status = nextStatus;
    mem.updatedAt = new Date().toISOString();
    mem.events.push({
      id: crypto.randomUUID(),
      status: nextStatus,
      note: notes[nextStatus],
      createdAt: mem.updatedAt,
    });
    return mem;
  },

  async logInjectionEvent(restaurantId: string, matchedRule: string, excerpt: string, source: string) {
    const validRestaurant = getOfficialDataset().restaurantsById.has(restaurantId);
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient && validRestaurant) {
      try {
        await prismaClient.injectionAuditLog.create({
          data: { restaurantId, matchedRule, excerpt, source },
        });
        return;
      } catch (err) {
        if (isPrismaUnavailableError(err)) {
          await disablePrismaFallback('unmigrated', err instanceof Error ? err.message.split('\n')[0] : String(err));
        } else {
          console.warn('[Twiggy Genie DB] Skipping injection audit DB insert:', err instanceof Error ? err.message.split('\n')[0] : err);
        }
      }
    }
    initMemorySeedLogs();
    const rest = getOfficialDataset().restaurantsById.get(restaurantId);
    memoryState.injectionLogs.unshift({
      id: crypto.randomUUID(),
      restaurantId,
      restaurantName: rest?.name,
      matchedRule,
      excerpt,
      source,
      createdAt: new Date().toISOString(),
    });
    if (memoryState.injectionLogs.length > 200) {
      memoryState.injectionLogs.length = 200;
    }
  },

  async listInjectionAuditLogs(limit = 50): Promise<InjectionAuditRecord[]> {
    const useDb = await isDatabaseActive();
    if (useDb && prismaClient) {
      try {
        const rows = await prismaClient.injectionAuditLog.findMany({
          include: { restaurant: true },
          orderBy: { createdAt: 'desc' },
          take: limit,
        });
        return rows.map((l) => ({
          id: l.id,
          restaurantId: l.restaurantId,
          restaurantName: l.restaurant.name,
          matchedRule: l.matchedRule,
          excerpt: l.excerpt,
          source: l.source,
          createdAt: l.createdAt.toISOString(),
        }));
      } catch (err) {
        if (isPrismaUnavailableError(err)) {
          await disablePrismaFallback('unmigrated', err instanceof Error ? err.message.split('\n')[0] : String(err));
        } else {
          throw err;
        }
      }
    }
    initMemorySeedLogs();
    return memoryState.injectionLogs.slice(0, limit);
  },

  async listIntents(): Promise<IntentRecord[]> {
    return getOfficialDataset().intents;
  },

  async getOrCreateConversation(userId: string, conversationId?: string, title?: string): Promise<MemoryConversation> {
    if (conversationId && memoryState.conversationsById.has(conversationId)) {
      const existing = memoryState.conversationsById.get(conversationId)!;
      if (existing.userId === userId) return existing;
    }
    const id = conversationId || crypto.randomUUID();
    const conv: MemoryConversation = {
      id,
      userId,
      title: (title ?? 'New Genie chat').slice(0, 60),
      updatedAt: new Date().toISOString(),
      messages: [],
    };
    memoryState.conversationsById.set(id, conv);
    return conv;
  },

  async appendMessage(
    userId: string,
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    toolCalls?: ToolCallTrace[],
  ): Promise<ChatMessageRecord> {
    const conv = await store.getOrCreateConversation(userId, conversationId, content.slice(0, 48));
    const msg: ChatMessageRecord = {
      id: crypto.randomUUID(),
      role,
      content,
      toolCalls,
      createdAt: new Date().toISOString(),
    };
    conv.messages.push(msg);
    conv.updatedAt = msg.createdAt;
    if (conv.messages.length === 1 && role === 'user') {
      conv.title = content.slice(0, 48);
    }
    return msg;
  },

  async listConversations(userId: string): Promise<ConversationSummary[]> {
    return [...memoryState.conversationsById.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        id: c.id,
        title: c.title,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
      }));
  },

  async getConversationMessages(userId: string, conversationId: string): Promise<ChatMessageRecord[]> {
    const conv = memoryState.conversationsById.get(conversationId);
    if (!conv || conv.userId !== userId) return [];
    return conv.messages;
  },

  async saveEvalRun(run: EvalRunSummary): Promise<EvalRunSummary> {
    memoryState.evalRuns.unshift(run);
    if (memoryState.evalRuns.length > 20) memoryState.evalRuns.length = 20;
    return run;
  },

  async listEvalRuns(): Promise<EvalRunSummary[]> {
    return memoryState.evalRuns;
  },
};
