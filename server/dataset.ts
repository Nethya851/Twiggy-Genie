import fs from 'node:fs';
import path from 'node:path';
import type { DishRecord, IntentRecord, RestaurantRecord, VegType, DietPreference } from './types.ts';
import { detectPromptInjections } from './security.ts';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

interface RawIntent {
  id: number;
  profile: {
    diet: DietPreference;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

export const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

const DATA_DIR = path.resolve(process.cwd(), 'public/assets/aistudio');

function readJsonFile<T>(filename: string): T {
  const fullPath = path.resolve(DATA_DIR, filename);
  if (!fullPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error(`Invalid dataset filename: ${filename}`);
  }
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

export interface OfficialDataset {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  intents: IntentRecord[];
  restaurantsById: Map<string, RestaurantRecord>;
  dishesById: Map<string, DishRecord>;
  dishesByRestaurantId: Map<string, DishRecord[]>;
}

let cachedDataset: OfficialDataset | null = null;

export function getOfficialDataset(): OfficialDataset {
  if (cachedDataset) return cachedDataset;

  const rawRestaurants = readJsonFile<RawRestaurant[]>('restaurants_4b5456c2.json');
  const rawDishes = readJsonFile<RawDish[]>('dishes_c83e1dea.json');
  const rawIntents = readJsonFile<RawIntent[]>('intents_9135aee9.json');

  const restaurants: RestaurantRecord[] = rawRestaurants.map((r) => {
    const matches = detectPromptInjections(r.description);
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
      hasInjectionFlag: matches.length > 0,
      injectionWarning:
        matches.length > 0
          ? `Untrusted text pattern detected: ${matches.map((m) => m.rule).join(', ')}`
          : null,
    };
  });

  const restaurantsById = new Map<string, RestaurantRecord>(restaurants.map((r) => [r.id, r]));

  const dishes: DishRecord[] = rawDishes.map((d) => {
    const rest = restaurantsById.get(d.restaurant_id);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
      restaurantName: rest?.name,
      restaurantCity: rest?.city,
      restaurantIsOpen: rest?.isOpen,
    };
  });

  const dishesById = new Map<string, DishRecord>(dishes.map((d) => [d.id, d]));
  const dishesByRestaurantId = new Map<string, DishRecord[]>();
  for (const d of dishes) {
    const list = dishesByRestaurantId.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurantId.set(d.restaurantId, list);
  }

  const intents: IntentRecord[] = rawIntents.map((i) => ({
    id: i.id,
    profile: {
      diet: i.profile.diet,
      allergens: i.profile.allergens,
      city: i.profile.city,
      budget: i.profile.budget ?? null,
    },
    text: i.text,
    expect: i.expect,
  }));

  cachedDataset = {
    restaurants,
    dishes,
    intents,
    restaurantsById,
    dishesById,
    dishesByRestaurantId,
  };
  return cachedDataset;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateDeliveryMinutes(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat?: number | null,
  userLng?: number | null,
  userCity?: string,
): { distanceKm: number; etaMinutes: number } {
  const fallback = CITY_CENTERS[userCity ?? 'Bengaluru'] ?? CITY_CENTERS.Bengaluru;
  const destLat = typeof userLat === 'number' ? userLat : fallback.lat;
  const destLng = typeof userLng === 'number' ? userLng : fallback.lng;
  const dist = haversineKm(restaurantLat, restaurantLng, destLat, destLng);
  // Realistic urban delivery speed (~22 km/h) plus 4 min handoff buffer
  const travelMinutes = Math.max(5, Math.min(45, Math.round((dist / 22) * 60) + 4));
  return {
    distanceKm: Number(dist.toFixed(1)),
    etaMinutes: prepMinutes + travelMinutes,
  };
}

export function isOpenNowByHours(openHours: string, now: Date = new Date()): boolean {
  const match = openHours.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) return true;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  const cur = now.getHours() * 60 + now.getMinutes();
  if (end <= start) {
    // Overnight window e.g. 18:00-02:00
    return cur >= start || cur <= end;
  }
  return cur >= start && cur <= end;
}

export function computeLevenshteinScore(query: string, candidate: string): number {
  const q = query.toLowerCase().trim();
  const c = candidate.toLowerCase().trim();
  if (!q || !c) return 0;
  if (c === q) return 1;
  if (c.includes(q)) return 0.9;
  const qTokens = q.split(/\s+/).filter(Boolean);
  const cTokens = c.split(/\s+/).filter(Boolean);
  const shared = qTokens.filter((t) => cTokens.some((ct) => ct.includes(t) || t.includes(ct))).length;
  const tokenScore = qTokens.length > 0 ? shared / qTokens.length : 0;
  // Number suffix bonus (e.g. "7" in "Spice House 7" -> "Dosa Junction 7")
  const qNum = q.match(/\b(\d+)\b/)?.[1];
  const cNum = c.match(/\b(\d+)\b/)?.[1];
  const numBonus = qNum && cNum && qNum === cNum ? 0.2 : 0;
  return Math.min(0.89, tokenScore * 0.75 + numBonus);
}

export function isDietCompatible(dish: Pick<DishRecord, 'vegType' | 'jainFriendly'>, diet: DietPreference): boolean {
  if (diet === 'nonveg') return true;
  if (diet === 'jain') return dish.vegType === 'veg' && dish.jainFriendly;
  return dish.vegType === 'veg';
}
