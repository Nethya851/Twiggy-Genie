# Twiggy Genie — AI-Powered Food Ordering Agent

Twiggy Genie is a full-stack food ordering web application built with **React + TypeScript**, **Node.js + Express**, **PostgreSQL + Prisma**, the official **Model Context Protocol TypeScript SDK** (`/mcp`), and the **Gemini Interactions API** (`@google/genai`).

It uses the exact official dataset (`public/assets/aistudio/`):
- **120 restaurants** (`R001`–`R120`, 6 cities: Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai)
- **3,000 dishes** (`D0001`–`D3000`, 25 per restaurant)
- **40 sample intents** (`id` 1–40)

## Key Features

- **Accounts, Profile & Bearer Tokens**: Password hashing via Node `scrypt`, dietary preferences (`veg`, `jain`, `nonveg`), allergen exclusions, city & address management, budget cap, and SHA-256 hashed per-user bearer tokens for `/mcp`.
- **Official Catalog & Filters**: Search restaurants (including fuzzy closest-match suggestions when an exact name like `Spice House 7` does not exist) and dishes with diet, allergen, price, spice (`0–5`), and open-now filtering.
- **Cart, Preview & Safety Guardrails**: Single-restaurant cart, itemized GST/delivery/ETA preview, automatic blocking of closed restaurants (`is_open: false`) and allergen conflicts, and mandatory explicit confirmation for orders exceeding **₹2,000**.
- **Order Tracking & Lifecycle Simulator**: Step orders through `PLACED → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` or cancel active orders.
- **Remote Streamable HTTP MCP Endpoint (`/mcp`)**: Stateless per-request JSON-RPC endpoint authenticated via per-user `Authorization: Bearer` tokens, registering exactly 8 tools:
  1. `search_restaurants`
  2. `get_restaurant_menu`
  3. `search_dishes`
  4. `manage_cart`
  5. `preview_order`
  6. `place_order`
  7. `cancel_order`
  8. `get_order_status`
- **Genie Multi-Turn Agent**: Server-side `@google/genai` Interactions API agent (`gemini-helium`) wired to the exact same 8 tool executors with prompt-injection neutralization (`<untrusted_catalog_data>` delimiters + rule audit trail).
- **Evaluation Suite**: Single-intent live tester inside the **Evaluate** tab, batch runner (`25` or all `40` intents), and CLI script (`scripts/eval.ts`).

## Free-Tier PostgreSQL Setup (Neon / Supabase)

Until `DATABASE_URL` is set, the app runs seamlessly in **read-only official JSON fallback mode** (using the exact uploaded JSON files with ephemeral session state for user accounts, carts, and orders).

To switch to persistent **PostgreSQL + Prisma** on a free tier:

1. Create a free PostgreSQL database (for example, on **Neon** or **Supabase**).
2. Add your connection string in **Settings → Secrets** (or local `.env`):
   ```env
   DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/twiggy_genie?sslmode=require"
   ```
3. Run the validated Prisma migration and idempotent dataset seed:
   ```bash
   npm run db:validate
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```
   The seed script upserts exact records (`120` restaurants, `3,000` dishes, `40` intents) and logs the `8` detected prompt-injection descriptions in `injection_audit_logs`.

## Running the App & Evaluation

```bash
# Start full-stack dev server on port 3000
npm run dev

# Build production frontend bundle
npm run build

# TypeScript check
npm run lint

# Run deterministic policy dry-run evaluation (all 40 official intents)
npm run eval

# Run live Gemini evaluation (requires GEMINI_API_KEY)
npx tsx scripts/eval.ts --live --limit=25
```

## Testing `/mcp` with `curl`

1. Sign in via **Profile** and generate a per-user bearer token.
2. Send a Streamable HTTP JSON-RPC request:
   ```bash
   curl -X POST http://localhost:3000/mcp \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```
