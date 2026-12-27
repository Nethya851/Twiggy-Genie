import { useState, useEffect } from 'react';
import { X, Plus, Minus, Trash2, AlertTriangle, ShieldAlert, CheckCircle2 } from 'lucide-react';
import type { Cart, Order, OrderPreview, UserProfile } from '../types.ts';
import { apiRequest } from '../api.ts';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile | null;
  token: string | null;
  cart: Cart;
  onCartChange: (cart: Cart) => void;
  onOrderPlaced: (order: Order) => void;
  onGoToProfile: () => void;
}

export function CartDrawer({
  open,
  onClose,
  user,
  token,
  cart,
  onCartChange,
  onOrderPlaced,
  onGoToProfile,
}: CartDrawerProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [address, setAddress] = useState('');
  const [budgetConfirmed, setBudgetConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.defaultAddress && !address) {
      setAddress(user.defaultAddress);
    }
  }, [user, address]);

  useEffect(() => {
    setPreview(null);
    setBudgetConfirmed(false);
    setError(null);
  }, [cart.subtotal, cart.itemCount, open]);

  if (!open) return null;

  async function mutateCart(action: 'update' | 'remove' | 'clear', dishId?: string, quantity?: number) {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const updated = await apiRequest<Cart>('/api/cart', {
        method: 'POST',
        token,
        body: { action, dishId, quantity },
      });
      onCartChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update cart.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePreview() {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<OrderPreview>('/api/orders/preview', {
        method: 'POST',
        token,
        body: { deliveryAddress: address.trim() || undefined },
      });
      setPreview(res);
      setBudgetConfirmed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePlaceOrder() {
    if (!token || !preview) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ order: Order }>('/api/orders', {
        method: 'POST',
        token,
        body: {
          deliveryAddress: address.trim() || preview.deliveryAddress,
          budgetConfirmed,
        },
      });
      onCartChange({
        restaurantId: null,
        restaurantName: null,
        restaurantCity: null,
        restaurantIsOpen: null,
        items: [],
        itemCount: 0,
        subtotal: 0,
      });
      setPreview(null);
      setBudgetConfirmed(false);
      onOrderPlaced(res.order);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order placement failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Shopping cart">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E7E2D9] px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[#1C1917]">Your cart</h2>
            {cart.restaurantName && (
              <p className="text-xs text-[#57534E]">
                {cart.restaurantName} · {cart.restaurantCity}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#57534E] transition-colors hover:bg-[#FAF8F5] hover:text-[#1C1917]"
            aria-label="Close cart"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {!user ? (
            <div className="flex flex-col items-start gap-4 py-12">
              <p className="text-sm text-[#57534E]">
                Sign in or create an account to save dishes, enforce your personal allergen and diet profile, and place orders.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToProfile();
                }}
                className="rounded-lg bg-[#D97706] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309] whitespace-nowrap"
              >
                Go to sign in
              </button>
            </div>
          ) : cart.items.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm text-[#57534E]">Your cart is empty.</p>
              <p className="mt-1 text-xs text-[#78716C]">Browse any open restaurant or ask Genie to build an order.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="divide-y divide-[#E7E2D9]">
                {cart.items.map((item) => (
                  <div key={item.dishId} className="flex items-start justify-between gap-4 py-4 first:pt-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#1C1917]">{item.dishName}</p>
                      <p className="mt-0.5 text-xs text-[#57534E]">
                        <span className="font-mono">{item.dishId}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="capitalize">{item.vegType}</span>
                        {item.jainFriendly && ' · Jain'}
                        {item.allergens.length > 0 && ` · Contains: ${item.allergens.join(', ')}`}
                      </p>
                      <p className="mt-1 text-sm font-medium text-[#1C1917] tabular-nums">
                        ₹{item.lineTotal}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] p-1">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void mutateCart('update', item.dishId, item.quantity - 1)}
                        className="rounded p-1 text-[#57534E] hover:bg-white hover:text-[#1C1917]"
                        aria-label={`Decrease quantity of ${item.dishName}`}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center text-xs font-medium tabular-nums">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void mutateCart('update', item.dishId, item.quantity + 1)}
                        className="rounded p-1 text-[#57534E] hover:bg-white hover:text-[#1C1917]"
                        aria-label={`Increase quantity of ${item.dishName}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between border-t border-[#E7E2D9] pt-4 text-sm">
                <span className="text-[#57534E]">Items subtotal</span>
                <span className="font-semibold text-[#1C1917] tabular-nums">₹{cart.subtotal}</span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#57534E]" htmlFor="cart-address">
                  Delivery address
                </label>
                <input
                  id="cart-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={`${user.city} City Center`}
                  className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1C1917] outline-none focus:border-[#D97706] focus:bg-white"
                />
              </div>

              {preview && (
                <div className="space-y-3 rounded-xl border border-[#E7E2D9] bg-[#FAF8F5] p-4">
                  <div className="flex items-center justify-between text-xs text-[#57534E]">
                    <span>Estimated delivery</span>
                    <span className="font-medium text-[#1C1917] tabular-nums">{preview.etaMinutes} min</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#57534E]">
                    <span>Subtotal</span>
                    <span className="tabular-nums">₹{preview.subtotal}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#57534E]">
                    <span>GST (5%)</span>
                    <span className="tabular-nums">₹{preview.tax}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#57534E]">
                    <span>Delivery fee {preview.deliveryFee === 0 ? '(free above ₹500)' : ''}</span>
                    <span className="tabular-nums">₹{preview.deliveryFee}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#E7E2D9] pt-2.5 text-sm font-semibold text-[#1C1917]">
                    <span>Total payable</span>
                    <span className="tabular-nums">₹{preview.total}</span>
                  </div>

                  {preview.safetyIssues.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                        <span>Safety guardrail blocked checkout</span>
                      </div>
                      {preview.safetyIssues.map((issue, idx) => (
                        <p key={`${issue.dishId}-${idx}`}>
                          {issue.dishName}: {issue.message}
                        </p>
                      ))}
                    </div>
                  )}

                  {preview.exceedsUserBudgetCap && (
                    <p className="text-xs text-amber-800">
                      Note: total exceeds your personal budget cap of ₹{preview.userBudgetCap}.
                    </p>
                  )}

                  {preview.requiresBudgetConfirmation && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      <input
                        type="checkbox"
                        checked={budgetConfirmed}
                        onChange={(e) => setBudgetConfirmed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-amber-400 accent-[#D97706]"
                      />
                      <span>
                        <strong className="flex items-center gap-1">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          High-value order confirmation required
                        </strong>
                        I confirm placing this order of ₹{preview.total} (above the ₹{preview.budgetThreshold} safety threshold).
                      </span>
                    </label>
                  )}

                  {preview.canPlaceOrder && !preview.requiresBudgetConfirmation && (
                    <p className="flex items-center gap-1.5 text-xs text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>All diet, allergen, and restaurant checks passed.</span>
                    </p>
                  )}
                </div>
              )}

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        {user && cart.items.length > 0 && (
          <div className="border-t border-[#E7E2D9] bg-white px-6 py-4 space-y-2.5">
            {!preview ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handlePreview()}
                className="w-full rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309] disabled:opacity-50"
              >
                {loading ? 'Checking order...' : 'Preview order & safety checks'}
              </button>
            ) : (
              <button
                type="button"
                disabled={
                  loading ||
                  !preview.canPlaceOrder ||
                  (preview.requiresBudgetConfirmation && !budgetConfirmed)
                }
                onClick={() => void handlePlaceOrder()}
                className="w-full rounded-lg bg-[#1C1917] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#292524] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading ? 'Placing order...' : `Confirm & place order · ₹${preview.total}`}
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void mutateCart('clear')}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E7E2D9] px-4 py-2 text-xs font-medium text-[#57534E] transition-colors hover:bg-[#FAF8F5] hover:text-[#1C1917]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear cart</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
