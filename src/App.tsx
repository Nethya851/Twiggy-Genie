/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback } from 'react';
import type { Cart, DatasetSummary, Order, UserProfile } from './types.ts';
import { apiRequest } from './api.ts';
import { ExploreView } from './components/ExploreView.tsx';
import { GenieView } from './components/GenieView.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { EvalView } from './components/EvalView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { CartDrawer } from './components/CartDrawer.tsx';

type TabKey = 'explore' | 'genie' | 'orders' | 'evaluate' | 'profile';

const EMPTY_CART: Cart = {
  restaurantId: null,
  restaurantName: null,
  restaurantCity: null,
  restaurantIsOpen: null,
  items: [],
  itemCount: 0,
  subtotal: 0,
};

const NAV_ITEMS: Array<{ key: TabKey; label: string }> = [
  { key: 'explore', label: 'Explore' },
  { key: 'genie', label: 'Genie' },
  { key: 'orders', label: 'Orders' },
  { key: 'evaluate', label: 'Evaluate' },
  { key: 'profile', label: 'Profile' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('explore');
  const [summary, setSummary] = useState<DatasetSummary | null>(null);
  // Session token lives strictly in React memory (never persisted in localStorage)
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [cartOpen, setCartOpen] = useState(false);
  const [genieSeedPrompt, setGenieSeedPrompt] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<DatasetSummary>('/api/dataset/summary')
      .then(setSummary)
      .catch(() => undefined);
  }, []);

  const refreshCart = useCallback(async (activeToken: string) => {
    try {
      const nextCart = await apiRequest<Cart>('/api/cart', { token: activeToken });
      setCart(nextCart);
    } catch {
      setCart(EMPTY_CART);
    }
  }, []);

  useEffect(() => {
    if (token) {
      void refreshCart(token);
    } else {
      setCart(EMPTY_CART);
    }
  }, [token, refreshCart]);

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => {
      setToast((cur) => (cur === message ? null : cur));
    }, 3600);
  }

  function handleAuth(nextUser: UserProfile, sessionToken: string) {
    setUser(nextUser);
    setToken(sessionToken);
    showToast(`Signed in as ${nextUser.name}.`);
    setActiveTab('explore');
  }

  async function handleLogout() {
    if (token) {
      await apiRequest('/api/auth/logout', { method: 'POST', token }).catch(() => undefined);
    }
    setUser(null);
    setToken(null);
    setCart(EMPTY_CART);
    showToast('Signed out.');
  }

  function handleOrderPlaced(order: Order) {
    showToast(`Order ${order.orderCode} placed for ₹${order.total}.`);
    setActiveTab('orders');
  }

  function goToGenie(seedPrompt?: string) {
    if (seedPrompt) setGenieSeedPrompt(seedPrompt);
    setActiveTab('genie');
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#1C1917]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E7E2D9] bg-[#FAF8F5]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setActiveTab('explore')}
            className="font-display text-xl font-bold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
          >
            Twiggy Genie
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.key
                    ? 'border-[#D97706] text-[#1C1917]'
                    : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="rounded-lg bg-[#1C1917] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#292524] whitespace-nowrap shrink-0 tabular-nums"
          >
            Cart{cart.itemCount > 0 ? ` (${cart.itemCount})` : ''}
          </button>
        </div>

        {/* Mobile navigation row */}
        <nav className="flex items-center gap-4 overflow-x-auto border-t border-[#E7E2D9] px-4 py-2 md:hidden" aria-label="Mobile">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.key ? 'text-[#B45309]' : 'text-[#57534E]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {toast && (
          <div className="mb-6 rounded-lg border border-[#D97706]/30 bg-[#FEF3C7] px-4 py-2.5 text-sm text-[#92400E]">
            {toast}
          </div>
        )}

        {activeTab === 'explore' && (
          <ExploreView
            summary={summary}
            user={user}
            token={token}
            onCartChange={setCart}
            onOpenCart={() => setCartOpen(true)}
            onGoToGenie={goToGenie}
            onGoToProfile={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'genie' && (
          <GenieView
            user={user}
            token={token}
            initialPrompt={genieSeedPrompt}
            onConsumePrompt={() => setGenieSeedPrompt(undefined)}
            onCartChange={setCart}
            onOpenCart={() => setCartOpen(true)}
            onGoToProfile={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'orders' && (
          <OrdersView
            user={user}
            token={token}
            onGoToProfile={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'evaluate' && <EvalView />}

        {activeTab === 'profile' && (
          <ProfileView
            summary={summary}
            user={user}
            token={token}
            onAuth={handleAuth}
            onLogout={() => void handleLogout()}
            onUserUpdated={setUser}
          />
        )}
      </main>

      <footer className="border-t border-[#E7E2D9] bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-2 px-4 py-6 text-xs text-[#57534E] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            Twiggy Genie · {summary ? `${summary.restaurants} restaurants, ${summary.dishes.toLocaleString()} dishes, ${summary.intents} intents` : 'Official dataset loaded'}
          </p>
          <p>
            {summary?.storageMode === 'postgresql'
              ? 'PostgreSQL via Prisma'
              : summary?.databaseStatus === 'unmigrated'
                ? 'JSON fallback (run npm run db:migrate && npm run db:seed)'
                : summary?.databaseStatus === 'unseeded'
                  ? 'JSON fallback (run npm run db:seed to populate PostgreSQL)'
                  : summary?.databaseStatus === 'unreachable'
                    ? 'JSON fallback (PostgreSQL unreachable)'
                    : 'Read-only JSON fallback (set DATABASE_URL for PostgreSQL)'}
            <span aria-hidden="true"> · </span>
            <span className="font-mono">/mcp</span>
          </p>
        </div>
      </footer>

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        user={user}
        token={token}
        cart={cart}
        onCartChange={setCart}
        onOrderPlaced={handleOrderPlaced}
        onGoToProfile={() => setActiveTab('profile')}
      />
    </div>
  );
}
