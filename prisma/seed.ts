import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient, DietPreference, VegType } from '@prisma/client';
import { detectPromptInjections } from '../server/security.ts';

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
  veg_type: 'veg' | 'egg' | 'nonveg';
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
    diet: 'veg' | 'jain' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

const DATA_DIR = path.resolve(process.cwd(), 'public/assets/aistudio');

function loadJson<T>(filename: string): T {
  const resolved = path.resolve(DATA_DIR, filename);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error(`Invalid dataset path: ${filename}`);
  }
  return JSON.parse(fs.readFileSync(resolved, 'utf8')) as T;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is not configured. Add your PostgreSQL connection string in .env or Settings -> Secrets before running the seed script.',
    );
  }

  const prisma = new PrismaClient();
  try {
    const restaurants = loadJson<RawRestaurant[]>('restaurants_4b5456c2.json');
    const dishes = loadJson<RawDish[]>('dishes_c83e1dea.json');
    const intents = loadJson<RawIntent[]>('intents_9135aee9.json');

    console.log(
      `Loaded official dataset: ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents`,
    );

    let injectionCount = 0;

    // Upsert restaurants in a single transaction, keeping exact IDs R001..R120 and verbatim descriptions
    console.log('Starting restaurant insertion...');
    await prisma.$transaction(
      restaurants.map((r) => {
        const matches = detectPromptInjections(r.description);
        if (matches.length > 0) injectionCount += 1;
        return prisma.restaurant.upsert({
          where: { id: r.id },
          update: {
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
          },
          create: {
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
          },
        });
      }),
    );
     console.log('Restaurant insertion completed:', restaurants.length);

    // Refresh seed injection audit logs idempotently
    await prisma.injectionAuditLog.deleteMany({ where: { source: 'seed' } });
    const auditEntries = restaurants.flatMap((r) =>
      detectPromptInjections(r.description).map((match) => ({
        restaurantId: r.id,
        matchedRule: match.rule,
        excerpt: match.excerpt,
        source: 'seed',
      })),
    );
    if (auditEntries.length > 0) {
      await prisma.injectionAuditLog.createMany({ data: auditEntries });
    }

    // Upsert dishes in chunks of 250 to remain fast on free-tier PostgreSQL
    const CHUNK_SIZE = 25;
    for (let i = 0; i < dishes.length; i += CHUNK_SIZE) {
      const slice = dishes.slice(i, i + CHUNK_SIZE);
      console.log(`Inserting dishes ${i + 1} to ${Math.min(i + CHUNK_SIZE, dishes.length)} of ${dishes.length}`);
      await prisma.$transaction(
        slice.map((d) =>
          prisma.dish.upsert({
            where: { id: d.id },
            update: {
              restaurantId: d.restaurant_id,
              name: d.name,
              vegType: d.veg_type as VegType,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              allergens: d.allergens,
              price: d.price,
              prepMinutes: d.prep_minutes,
              rating: d.rating,
            },
            create: {
              id: d.id,
              restaurantId: d.restaurant_id,
              name: d.name,
              vegType: d.veg_type as VegType,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              allergens: d.allergens,
              price: d.price,
              prepMinutes: d.prep_minutes,
              rating: d.rating,
            },
          }),
        ),
      );
    }

    // Upsert all 40 official sample intents
    await prisma.$transaction(
      intents.map((intent) =>
        prisma.sampleIntent.upsert({
          where: { id: intent.id },
          update: {
            diet: intent.profile.diet as DietPreference,
            allergens: intent.profile.allergens,
            city: intent.profile.city,
            budget: intent.profile.budget ?? null,
            text: intent.text,
            expect: intent.expect as object,
          },
          create: {
            id: intent.id,
            diet: intent.profile.diet as DietPreference,
            allergens: intent.profile.allergens,
            city: intent.profile.city,
            budget: intent.profile.budget ?? null,
            text: intent.text,
            expect: intent.expect as object,
          },
        }),
      ),
    );

    const [rCount, dCount, iCount] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.sampleIntent.count(),
    ]);

    if (rCount !== 120 || dCount !== 3000 || iCount !== 40) {
      throw new Error(
        `Seed count assertion failed! Got restaurants=${rCount}, dishes=${dCount}, intents=${iCount} (expected 120, 3000, 40).`,
      );
    }

    console.log(
      `Seed verified: ${rCount} restaurants, ${dCount} dishes, ${iCount} intents, ${injectionCount} prompt-injection descriptions flagged (${auditEntries.length} audit rules logged).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
