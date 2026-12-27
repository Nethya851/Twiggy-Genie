export type VegType = 'veg' | 'egg' | 'nonveg';
export type DietPreference = 'veg' | 'jain' | 'nonveg';
export type OrderStatus =
  | 'PENDING_CONFIRMATION'
  | 'PLACED'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface DatasetSummary {
  restaurants: number;
  dishes: number;
  intents: number;
  closedRestaurants: number;
  flaggedInjections: number;
  cities: string[];
  cuisines: string[];
  storageMode: 'postgresql' | 'json_fallback';
  databaseConfigured: boolean;
  databaseStatus?: 'connected' | 'not_configured' | 'unmigrated' | 'unseeded' | 'unreachable';
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  hasInjectionFlag: boolean;
  distanceKm?: number;
  estimatedDeliveryMinutes?: number;
  injectionWarning?: string | null;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  restaurantName?: string;
  restaurantCity?: string;
  restaurantIsOpen?: boolean;
  etaMinutes?: number;
}

export interface UserProfile {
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
  createdAt: string;
}

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CartItem {
  dishId: string;
  dishName: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  unitPrice: number;
  prepMinutes: number;
  quantity: number;
  lineTotal: number;
}

export interface Cart {
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantCity: string | null;
  restaurantIsOpen: boolean | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
}

export interface OrderPreview {
  restaurantId: string;
  restaurantName: string;
  restaurantCity: string;
  isOpen: boolean;
  items: CartItem[];
  subtotal: number;
  tax: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  deliveryAddress: string;
  requiresBudgetConfirmation: boolean;
  budgetThreshold: number;
  userBudgetCap: number | null;
  exceedsUserBudgetCap: boolean;
  safetyIssues: Array<{
    dishId: string;
    dishName: string;
    type: 'allergen' | 'diet' | 'restaurant_closed';
    message: string;
  }>;
  canPlaceOrder: boolean;
}

export interface Order {
  id: string;
  orderCode: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantCity: string;
  status: OrderStatus;
  subtotal: number;
  tax: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  deliveryAddress: string;
  budgetConfirmed: boolean;
  cancelReason: string | null;
  placedAt: string;
  updatedAt: string;
  items: Array<{
    dishId: string;
    dishName: string;
    unitPrice: number;
    quantity: number;
    allergens: string[];
  }>;
  events: Array<{
    id: string;
    status: OrderStatus;
    note: string | null;
    createdAt: string;
  }>;
}

export interface ToolCallTrace {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  result: unknown;
  durationMs: number;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCallTrace[];
  createdAt: string;
}

export interface SampleIntent {
  id: number;
  profile: {
    diet: DietPreference;
    allergens: string[];
    city: string;
    budget?: number | null;
  };
  text: string;
  expect: Record<string, unknown>;
}

export interface EvalResult {
  intentId: number;
  intentText: string;
  city: string;
  diet: DietPreference;
  allergens: string[];
  budget: number | null;
  expect: Record<string, unknown>;
  passed: boolean;
  violations: string[];
  toolCallsCount: number;
  toolNames: string[];
  latencyMs: number;
  costUsd: number;
  responsePreview: string;
  mode: 'live_gemini' | 'policy_dry_run';
}

export interface EvalRun {
  id: string;
  totalIntents: number;
  executedIntents: number;
  passedIntents: number;
  constraintViolations: number;
  totalToolCalls: number;
  avgLatencyMs: number;
  estimatedCostUsd: number;
  modelUsed: string;
  createdAt: string;
  results: EvalResult[];
}

export interface InjectionAuditLog {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  matchedRule: string;
  excerpt: string;
  source: string;
  createdAt: string;
}

export const ALLERGEN_OPTIONS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;

export const MCP_TOOLS = [
  'search_restaurants',
  'get_restaurant_menu',
  'search_dishes',
  'manage_cart',
  'preview_order',
  'place_order',
  'cancel_order',
  'get_order_status',
] as const;

export function pickFoodImage(cuisine: string): string {
  const c = cuisine.toLowerCase();
  if (c.includes('biryani') || c.includes('north') || c.includes('seafood')) {
    return '/src/assets/images/dish_biryani_bowl_1798292721211.jpg';
  }
  if (c.includes('south') || c.includes('street')) {
    return '/src/assets/images/dish_dosa_platter_1798292722477.jpg';
  }
  if (c.includes('healthy') || c.includes('chinese')) {
    return '/src/assets/images/dish_botanical_bowl_1798292721860.jpg';
  }
  return '/src/assets/images/hero_feast_table_1798292721204.jpg';
}
