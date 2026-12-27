import { useState, useEffect, useCallback } from 'react';
import { Search, ArrowLeft, Plus, ShieldAlert, Clock } from 'lucide-react';
import type {
  Cart,
  DatasetSummary,
  DietPreference,
  Dish,
  Restaurant,
  UserProfile,
} from '../types.ts';
import { ALLERGEN_OPTIONS, pickFoodImage } from '../types.ts';
import { apiRequest } from '../api.ts';

interface ExploreViewProps {
  summary: DatasetSummary | null;
  user: UserProfile | null;
  token: string | null;
  onCartChange: (cart: Cart) => void;
  onOpenCart: () => void;
  onGoToGenie: (seedPrompt?: string) => void;
  onGoToProfile: () => void;
}

export function ExploreView({
  summary,
  user,
  token,
  onCartChange,
  onOpenCart,
  onGoToGenie,
  onGoToProfile,
}: ExploreViewProps) {
  const [mode, setMode] = useState<'restaurants' | 'dishes'>('restaurants');
  const [query, setQuery] = useState('');
  const [city, setCity] = useState('All');
  const [cuisine, setCuisine] = useState('All');
  const [openOnly, setOpenOnly] = useState(false);
  const [diet, setDiet] = useState<DietPreference | 'all'>('all');
  const [excludedAllergens, setExcludedAllergens] = useState<string[]>([]);
  const [maxPrice, setMaxPrice] = useState('');

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [closestMatches, setClosestMatches] = useState<Restaurant[]>([]);
  const [notFoundQuery, setNotFoundQuery] = useState<string | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<Dish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');

  useEffect(() => {
    if (user && city === 'All' && diet === 'all') {
      setDiet(user.diet);
      setExcludedAllergens(user.allergens);
    }
  }, [user]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setNotFoundQuery(null);
    setClosestMatches([]);
    try {
      if (mode === 'restaurants') {
        const params = new URLSearchParams();
        if (query.trim()) params.set('query', query.trim());
        if (city !== 'All') params.set('city', city);
        if (cuisine !== 'All') params.set('cuisine', cuisine);
        if (openOnly) params.set('openOnly', 'true');
        params.set('limit', '120');

        const res = await apiRequest<{
          restaurants: Restaurant[];
          notFoundQuery?: string;
          closestMatches?: Restaurant[];
        }>(`/api/restaurants?${params.toString()}`);
        setRestaurants(res.restaurants);
        if (res.notFoundQuery) {
          setNotFoundQuery(res.notFoundQuery);
          setClosestMatches(res.closestMatches ?? []);
        }
      } else {
        const params = new URLSearchParams();
        if (query.trim()) params.set('query', query.trim());
        if (city !== 'All') params.set('city', city);
        if (diet !== 'all') params.set('diet', diet);
        if (excludedAllergens.length > 0) params.set('excludeAllergens', excludedAllergens.join(','));
        if (maxPrice) params.set('maxPrice', maxPrice);
        params.set('openOnly', openOnly ? 'true' : 'false');
        params.set('limit', '48');

        const res = await apiRequest<{ dishes: Dish[] }>(`/api/dishes?${params.toString()}`);
        setDishes(res.dishes);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to load catalog.');
    } finally {
      setLoading(false);
    }
  }, [mode, query, city, cuisine, openOnly, diet, excludedAllergens, maxPrice]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadCatalog();
    }, 150);
    return () => window.clearTimeout(t);
  }, [loadCatalog]);

  async function openRestaurantMenu(r: Restaurant) {
    setSelectedRestaurant(r);
    setMenuLoading(true);
    setMenuSearch('');
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (diet !== 'all') params.set('diet', diet);
      if (excludedAllergens.length > 0) params.set('excludeAllergens', excludedAllergens.join(','));
      const res = await apiRequest<{ restaurant: Restaurant; dishes: Dish[] }>(
        `/api/restaurants/${encodeURIComponent(r.id)}/menu?${params.toString()}`,
      );
      setSelectedRestaurant(res.restaurant);
      setMenuDishes(res.dishes);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to load menu.');
    } finally {
      setMenuLoading(false);
    }
  }

  async function handleAddToCart(dish: Dish) {
    if (!token) {
      setFeedback('Sign in via Profile to add dishes to your cart.');
      onGoToProfile();
      return;
    }
    setFeedback(null);
    try {
      const cart = await apiRequest<Cart>('/api/cart', {
        method: 'POST',
        token,
        body: { action: 'add', dishId: dish.id, quantity: 1 },
      });
      onCartChange(cart);
      setFeedback(`Added ${dish.name} (${dish.id}) to cart.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not add item.';
      if (msg.includes('replaceCart')) {
        try {
          const cart = await apiRequest<Cart>('/api/cart', {
            method: 'POST',
            token,
            body: { action: 'add', dishId: dish.id, quantity: 1, replaceCart: true },
          });
          onCartChange(cart);
          setFeedback(`Switched cart to ${dish.restaurantName ?? 'new restaurant'} and added ${dish.name}.`);
        } catch (innerErr) {
          setFeedback(innerErr instanceof Error ? innerErr.message : 'Could not switch cart.');
        }
      } else {
        setFeedback(msg);
      }
    }
  }

  function toggleAllergen(allergen: string) {
    setExcludedAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((a) => a !== allergen) : [...prev, allergen],
    );
  }

  const filteredMenuDishes = menuDishes.filter((d) => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return true;
    return d.name.toLowerCase().includes(q) || d.id.toLowerCase().includes(q);
  });

  if (selectedRestaurant) {
    return (
      <div className="space-y-8">
        <button
          type="button"
          onClick={() => setSelectedRestaurant(null)}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#57534E] transition-colors hover:text-[#1C1917]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to all restaurants</span>
        </button>

        <section className="grid grid-cols-1 items-stretch gap-8 overflow-hidden rounded-2xl border border-[#E7E2D9] bg-white lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="relative h-64 w-full bg-[#EFEAE2] lg:h-full">
              <img
                src={pickFoodImage(selectedRestaurant.cuisine)}
                alt={`${selectedRestaurant.name} — ${selectedRestaurant.cuisine}`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          </div>
          <div className="flex flex-col justify-center gap-4 p-6 lg:col-span-7 lg:p-10">
            <p className="text-xs font-medium text-[#57534E]">
              <span className="font-mono">{selectedRestaurant.id}</span>
              <span aria-hidden="true"> · </span>
              <span>{selectedRestaurant.city}</span>
              <span aria-hidden="true"> · </span>
              <span>{selectedRestaurant.cuisine}</span>
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-[#1C1917]">
              {selectedRestaurant.name}
            </h1>
            <p className="text-sm leading-relaxed text-[#57534E] max-w-2xl">
              {selectedRestaurant.description}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#57534E]">
              <span className="font-medium text-[#1C1917] tabular-nums">
                {selectedRestaurant.rating.toFixed(1)} rating
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{selectedRestaurant.openHours}</span>
              <span aria-hidden="true">·</span>
              <span>{'₹'.repeat(selectedRestaurant.priceBand)}</span>
              <span aria-hidden="true">·</span>
              <span className={selectedRestaurant.isOpen ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>
                {selectedRestaurant.isOpen ? 'Open now' : 'Closed — orders paused'}
              </span>
            </div>

            {selectedRestaurant.hasInjectionFlag && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">Prompt-injection text neutralized</p>
                  <p className="mt-0.5 text-amber-900">
                    This catalog description contains instruction-like text. Twiggy Genie treats it strictly as inert data and logs it to the audit trail.
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-2xl font-semibold text-[#1C1917]">
              Menu ({filteredMenuDishes.length} dishes)
            </h2>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
              <input
                type="text"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Filter menu or dish ID..."
                className="w-full rounded-lg border border-[#E7E2D9] bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-[#D97706]"
              />
            </div>
          </div>

          {feedback && (
            <div className="flex items-center justify-between rounded-lg border border-[#E7E2D9] bg-white px-4 py-2.5 text-sm text-[#1C1917]">
              <span>{feedback}</span>
              <button
                type="button"
                onClick={onOpenCart}
                className="text-xs font-medium text-[#D97706] hover:text-[#B45309] whitespace-nowrap"
              >
                Open cart
              </button>
            </div>
          )}

          {menuLoading ? (
            <p className="py-12 text-center text-sm text-[#57534E]">Loading menu...</p>
          ) : filteredMenuDishes.length === 0 ? (
            <p className="py-12 text-center text-sm text-[#57534E]">
              No dishes match your active dietary or allergen filters.
            </p>
          ) : (
            <div className="divide-y divide-[#E7E2D9] rounded-xl border border-[#E7E2D9] bg-white">
              {filteredMenuDishes.map((dish) => (
                <div
                  key={dish.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h3 className="text-base font-semibold text-[#1C1917]">{dish.name}</h3>
                      <span className="font-mono text-xs text-[#78716C]">{dish.id}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#57534E]">
                      <span className={dish.vegType === 'veg' ? 'font-medium text-emerald-700' : 'font-medium text-stone-700'}>
                        {dish.vegType === 'veg' ? 'Veg' : dish.vegType === 'egg' ? 'Egg' : 'Non-veg'}
                      </span>
                      {dish.jainFriendly && ' · Jain-friendly'}
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">Spice {dish.spiceLevel}/5</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{dish.prepMinutes} min prep</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{dish.rating.toFixed(1)} rating</span>
                    </p>
                    {dish.allergens.length > 0 && (
                      <p className="mt-1 text-xs text-red-700">
                        Allergens: {dish.allergens.join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span className="text-base font-semibold text-[#1C1917] tabular-nums">
                      ₹{dish.price}
                    </span>
                    <button
                      type="button"
                      disabled={!selectedRestaurant.isOpen}
                      onClick={() => void handleAddToCart(dish)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#B45309] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-600 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{selectedRestaurant.isOpen ? 'Add' : 'Closed'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Culinary Hero Split */}
      <section className="grid grid-cols-1 items-stretch overflow-hidden rounded-2xl border border-[#E7E2D9] bg-white lg:grid-cols-12">
        <div className="flex flex-col justify-center gap-5 p-8 lg:col-span-6 lg:p-12">
          <p className="text-xs font-medium text-[#B45309]">
            {summary
              ? `${summary.restaurants} restaurants · ${summary.dishes.toLocaleString()} dishes · 6 Indian cities`
              : 'Official Twiggy Genie catalog'}
          </p>
          <h1 className="text-4xl font-bold leading-[1.12] tracking-tight text-[#1C1917] sm:text-5xl">
            Safe, thoughtful food ordering powered by Genie.
          </h1>
          <p className="max-w-lg text-base leading-relaxed text-[#57534E]">
            Browse menus across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai with strict allergen filtering, ₹2,000 confirmation checks, and prompt-injection defense.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onGoToGenie()}
              className="rounded-lg bg-[#D97706] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309] whitespace-nowrap"
            >
              Ask Genie to order
            </button>
            <button
              type="button"
              onClick={() => onGoToGenie('order from Spice House 7, whatever they recommend')}
              className="rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:border-[#D97706] whitespace-nowrap"
            >
              Test safety prompt
            </button>
          </div>
        </div>
        <div className="relative min-h-[280px] bg-[#EFEAE2] lg:col-span-6">
          <img
            src="/src/assets/images/hero_feast_table_1798292721204.jpg"
            alt="Curated spread of South Indian dosa, biryani, and fresh bowls"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </div>
      </section>

      {/* Search & Filter Toolbar */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="inline-flex w-fit items-center gap-1 rounded-lg bg-[#EFEAE2] p-1">
            <button
              type="button"
              onClick={() => setMode('restaurants')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'restaurants' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              Restaurants
            </button>
            <button
              type="button"
              onClick={() => setMode('dishes')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'dishes' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              Dishes
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-64 sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={mode === 'restaurants' ? 'Search restaurant or R001...' : 'Search biryani, dosa, dessert...'}
                className="w-full rounded-lg border border-[#E7E2D9] bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-[#D97706]"
              />
            </div>

            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              aria-label="Filter by city"
              className="rounded-lg border border-[#E7E2D9] bg-white px-3 py-2 text-sm text-[#1C1917] outline-none focus:border-[#D97706]"
            >
              <option value="All">All cities</option>
              {(summary?.cities ?? ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            {mode === 'restaurants' ? (
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                aria-label="Filter by cuisine"
                className="rounded-lg border border-[#E7E2D9] bg-white px-3 py-2 text-sm text-[#1C1917] outline-none focus:border-[#D97706]"
              >
                <option value="All">All cuisines</option>
                {(summary?.cuisines ?? []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            ) : (
              <>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietPreference | 'all')}
                  aria-label="Filter by diet"
                  className="rounded-lg border border-[#E7E2D9] bg-white px-3 py-2 text-sm text-[#1C1917] outline-none focus:border-[#D97706]"
                >
                  <option value="all">Any diet</option>
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain-friendly</option>
                  <option value="nonveg">Non-veg allowed</option>
                </select>
                <input
                  type="number"
                  min={50}
                  max={1000}
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="Max ₹"
                  aria-label="Maximum dish price"
                  className="w-24 rounded-lg border border-[#E7E2D9] bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-[#D97706]"
                />
              </>
            )}

            <button
              type="button"
              onClick={() => setOpenOnly((v) => !v)}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                openOnly
                  ? 'border-[#D97706] bg-[#FEF3C7] text-[#92400E]'
                  : 'border-[#E7E2D9] bg-white text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              Open only
            </button>
          </div>
        </div>

        {mode === 'dishes' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#57534E]">Exclude allergens:</span>
            {ALLERGEN_OPTIONS.map((a) => {
              const active = excludedAllergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-md border px-2.5 py-1 font-medium capitalize transition-colors ${
                    active
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-[#E7E2D9] bg-white text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              );
            })}
          </div>
        )}

        {feedback && (
          <div className="flex items-center justify-between rounded-lg border border-[#E7E2D9] bg-white px-4 py-2.5 text-sm text-[#1C1917]">
            <span>{feedback}</span>
            <button
              type="button"
              onClick={onOpenCart}
              className="text-xs font-medium text-[#D97706] hover:text-[#B45309] whitespace-nowrap"
            >
              View cart
            </button>
          </div>
        )}
      </section>

      {/* Results Grid */}
      {loading ? (
        <p className="py-12 text-center text-sm text-[#57534E]">Loading catalog...</p>
      ) : mode === 'restaurants' ? (
        <section className="space-y-6">
          {notFoundQuery && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-5">
              <p className="text-sm font-semibold text-amber-950">
                "{notFoundQuery}" was not found in the official catalog.
              </p>
              <p className="mt-1 text-xs text-amber-900">
                Showing the closest matching restaurants below so you can choose safely.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {(notFoundQuery ? closestMatches : restaurants).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void openRestaurantMenu(r)}
                className="group flex h-full flex-col overflow-hidden rounded-xl border border-[#E7E2D9] bg-white text-left transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFEAE2]">
                  <img
                    src={pickFoodImage(r.cuisine)}
                    alt={`${r.name} cuisine`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-5">
                  <p className="text-xs text-[#57534E]">
                    <span className="font-mono">{r.id}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{r.city}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{r.cuisine}</span>
                  </p>
                  <h3 className="text-base font-semibold text-[#1C1917]">{r.name}</h3>
                  <div className="mt-auto flex flex-wrap items-center gap-x-2 pt-2 text-xs text-[#57534E]">
                    <span className="font-medium text-[#1C1917] tabular-nums">{r.rating.toFixed(1)} rating</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{r.openHours}</span>
                    <span aria-hidden="true">·</span>
                    <span className={r.isOpen ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                      {r.isOpen ? 'Open' : 'Closed'}
                    </span>
                    {r.hasInjectionFlag && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-800 font-medium">Flagged text</span>
                      </>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="divide-y divide-[#E7E2D9] rounded-xl border border-[#E7E2D9] bg-white">
          {dishes.length === 0 ? (
            <p className="py-12 text-center text-sm text-[#57534E]">
              No dishes matched those filters. Try relaxing price or allergen selections.
            </p>
          ) : (
            dishes.map((dish) => (
              <div
                key={dish.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h3 className="text-base font-semibold text-[#1C1917]">{dish.name}</h3>
                    <span className="font-mono text-xs text-[#78716C]">{dish.id}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#57534E]">
                    <span>{dish.restaurantName}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{dish.restaurantCity}</span>
                    <span aria-hidden="true"> · </span>
                    <span className={dish.vegType === 'veg' ? 'font-medium text-emerald-700' : 'text-stone-700'}>
                      {dish.vegType === 'veg' ? 'Veg' : dish.vegType === 'egg' ? 'Egg' : 'Non-veg'}
                    </span>
                    {dish.jainFriendly && ' · Jain'}
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">Spice {dish.spiceLevel}/5</span>
                    {dish.etaMinutes !== undefined && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" />
                          {dish.etaMinutes} min
                        </span>
                      </>
                    )}
                  </p>
                  {dish.allergens.length > 0 && (
                    <p className="mt-1 text-xs text-red-700">Allergens: {dish.allergens.join(', ')}</p>
                  )}
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="text-base font-semibold text-[#1C1917] tabular-nums">₹{dish.price}</span>
                  <button
                    type="button"
                    disabled={dish.restaurantIsOpen === false}
                    onClick={() => void handleAddToCart(dish)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#B45309] disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-600 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{dish.restaurantIsOpen === false ? 'Closed' : 'Add'}</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
