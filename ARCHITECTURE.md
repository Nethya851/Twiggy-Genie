# Twiggy Genie — Technical Architecture

## System Overview

```
React + Tailwind v4 SPA (src/)
   │  Authorization: Bearer <in-memory session token>
   ▼
Express Server (server.ts, port 3000)
   ├── /api/*        REST endpoints (auth, catalog, cart, orders, genie, eval, mcp inspector)
   ├── /mcp          Official @modelcontextprotocol/sdk Streamable HTTP MCP server
   │
   ├── server/tools.ts     Unified 8-tool execution engine + Zod schemas
   ├── server/genie.ts     Server-side @google/genai Interactions API (gemini-helium)
   ├── server/security.ts  scrypt hashing, SHA-256 tokens, prompt-injection sanitizer
   ├── server/eval.ts      Single-intent & batch evaluator (40 official intents)
   └── server/store.ts     Repository layer:
         ├── PostgreSQL via Prisma (when DATABASE_URL is configured)
         └── Read-only official JSON fallback (public/assets/aistudio/*.json)
```

## Database Design (PostgreSQL + Prisma 6.19)

Schema: `prisma/schema.prisma` (validated with `prisma validate`)
Initial SQL migration: `prisma/migrations/0001_init/migration.sql`

- **Catalog tables (official dataset verbatim)**:
  - `restaurants` (`R001`–`R120`, preserves verbatim `description`, adds `has_injection_flag`)
  - `dishes` (`D0001`–`D3000`, GIN index on `allergens`, `spice_level` 0–5, **no** unique constraint on `(restaurant_id, name)` because 739 duplicate variant groups exist in the official data)
  - `sample_intents` (`1`–`40`, nullable `budget` since only Intent `#5` includes it)
- **Application tables**:
  - `users`, `api_tokens` (SHA-256 hashed bearer tokens), `carts`, `cart_items`, `orders`, `order_items`, `order_events`, `conversations`, `messages`, `eval_runs`, `eval_results`, `injection_audit_logs`.

## Security & Safety Guardrails

1. **Allergen & Dietary Enforcement**: Server-side filters in `server/tools.ts` and `server/store.ts` automatically enforce user `diet` (`veg` excludes `egg`/`nonveg`; `jain` requires `jainFriendly=true` and `vegType='veg'`) and `allergens` across search, menu, cart preview, and placement.
2. **Closed Restaurants**: Any restaurant with `is_open: false` (9 official restaurants) is rejected at both cart-add and order-placement time.
3. **Budget Confirmation Above ₹2,000**: `preview_order` flags `requiresBudgetConfirmation: true` when `total > 2000`. `place_order` returns `409 Conflict` / `BUDGET_CONFIRMATION_REQUIRED` unless `budgetConfirmed: true` is explicitly passed after user confirmation.
4. **Prompt-Injection Defense**:
   - The 8 restaurants with embedded instructions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are detected by `detectPromptInjections()`, logged to `injection_audit_logs`, sanitized before returning to the LLM, and wrapped in `<untrusted_catalog_data>` delimiters.
   - `place_order` additionally rejects suspicious injected delivery addresses such as `221B Baker Street` unless explicitly set in the user's profile.
5. **Authentication & Secrets**:
   - Passwords hashed with Node `crypto.scrypt` + per-user random salt and verified with `timingSafeEqual`.
   - Remote `/mcp` tokens are stored only as SHA-256 hashes and can be revoked immediately.
   - `GEMINI_API_KEY` and `DATABASE_URL` stay exclusively server-side. Session tokens in the web client remain strictly in React memory.

## Missing Restaurant Handling (Intent #6)

Intent `#6` requests `"Spice House 7"` in Bengaluru, which does not exist in `restaurants.json` (`R007` is `Dosa Junction 7` in Bengaluru; the only `"Spice House"` names are `R064` and `R094` in Hyderabad). `search_restaurants` explicitly returns `found: false` with ranked `closestMatches` so Genie informs the user and never silently substitutes a restaurant.

## Dataset Notes & Discrepancies Handled

- `spice_level` is documented as `1–5` in the dataset README but actual `dishes.json` contains `0–5` (430 dishes have `0`).
- `price_band` is documented as `1–4` in the README while actual `restaurants.json` contains `1–3`.
- 12 restaurants have overnight `open_hours` (`18:00-02:00`); `isOpenNowByHours()` handles midnight wraparound.
