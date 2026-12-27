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

export interface RestaurantRecord {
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

export interface DishRecord {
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

export interface IntentRecord {
  id: number;
  profile: {
    diet: DietPreference;
    allergens: string[];
    city: string;
    budget?: number | null;
  };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
    [key: string]: unknown;
  };
}

export interface SafeUser {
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

export interface ApiTokenSummary {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CartItemView {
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

export interface CartView {
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantCity: string | null;
  restaurantIsOpen: boolean | null;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
}

export interface OrderPreview {
  restaurantId: string;
  restaurantName: string;
  restaurantCity: string;
  isOpen: boolean;
  items: CartItemView[];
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

export interface OrderRecord {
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

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCallTrace[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export interface EvalResultRecord {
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

export interface EvalRunSummary {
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
  results: EvalResultRecord[];
}

export interface InjectionAuditRecord {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  matchedRule: string;
  excerpt: string;
  source: string;
  createdAt: string;
}

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'get_restaurant_menu',
  'search_dishes',
  'manage_cart',
  'preview_order',
  'place_order',
  'cancel_order',
  'get_order_status',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];
