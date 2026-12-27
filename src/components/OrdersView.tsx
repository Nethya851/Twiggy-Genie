import { useState, useEffect, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Order, OrderStatus, UserProfile } from '../types.ts';
import { apiRequest } from '../api.ts';

interface OrdersViewProps {
  user: UserProfile | null;
  token: string | null;
  onGoToProfile: () => void;
}

const STEPS: OrderStatus[] = [
  'PLACED',
  'CONFIRMED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_CONFIRMATION: 'Pending confirmation',
  PLACED: 'Placed',
  CONFIRMED: 'Confirmed',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function OrdersView({ user, token, onGoToProfile }: OrdersViewProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ orders: Order[] }>('/api/orders', { token });
      setOrders(res.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function advanceOrder(orderId: string) {
    if (!token) return;
    setError(null);
    try {
      const res = await apiRequest<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
        method: 'POST',
        token,
      });
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not advance order.');
    }
  }

  async function cancelOrder(orderId: string) {
    if (!token) return;
    setError(null);
    try {
      const res = await apiRequest<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        token,
        body: { reason: 'Cancelled by customer from Orders view' },
      });
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel order.');
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-[#E7E2D9] bg-white p-10 text-center">
        <h1 className="text-3xl font-bold text-[#1C1917]">Order tracking</h1>
        <p className="mt-3 text-sm text-[#57534E]">
          Sign in to view placed orders, simulate the delivery lifecycle, or cancel active orders.
        </p>
        <button
          type="button"
          onClick={onGoToProfile}
          className="mt-6 rounded-lg bg-[#D97706] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309]"
        >
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-[#1C1917]">Orders &amp; lifecycle simulator</h1>
          <p className="mt-1 text-sm text-[#57534E]">
            Track placed orders, simulate kitchen progress step by step, or cancel eligible orders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E2D9] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#FAF8F5]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          {error}
        </p>
      )}

      {loading && orders.length === 0 ? (
        <p className="py-12 text-center text-sm text-[#57534E]">Loading orders...</p>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-[#E7E2D9] bg-white p-12 text-center">
          <p className="text-sm text-[#57534E]">No orders placed yet.</p>
          <p className="mt-1 text-xs text-[#78716C]">Add items from Explore or ask Genie to preview and place an order.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {orders.map((order) => {
            const currentIdx = STEPS.indexOf(order.status);
            const canAdvance = order.status !== 'CANCELLED' && order.status !== 'DELIVERED';
            const canCancel =
              order.status !== 'CANCELLED' &&
              order.status !== 'DELIVERED' &&
              order.status !== 'OUT_FOR_DELIVERY';

            return (
              <article key={order.id} className="rounded-xl border border-[#E7E2D9] bg-white p-6">
                <div className="flex flex-col gap-3 border-b border-[#E7E2D9] pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-xs text-[#57534E]">
                      <span className="font-mono font-medium text-[#1C1917]">{order.orderCode}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{order.restaurantName} ({order.restaurantId})</span>
                      <span aria-hidden="true"> · </span>
                      <span>{order.restaurantCity}</span>
                    </p>
                    <p className="mt-1 text-sm font-medium text-[#1C1917]">
                      Status:{' '}
                      <span
                        className={
                          order.status === 'CANCELLED'
                            ? 'text-red-700'
                            : order.status === 'DELIVERED'
                              ? 'text-emerald-700'
                              : 'text-[#B45309]'
                        }
                      >
                        {STATUS_LABELS[order.status]}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">ETA {order.etaMinutes} min</span>
                    </p>
                    <p className="mt-0.5 text-xs text-[#57534E]">
                      Deliver to: {order.deliveryAddress}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canAdvance && (
                      <button
                        type="button"
                        onClick={() => void advanceOrder(order.id)}
                        className="rounded-lg bg-[#D97706] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#B45309] whitespace-nowrap"
                      >
                        Advance status
                      </button>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        onClick={() => void cancelOrder(order.id)}
                        className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                      >
                        Cancel order
                      </button>
                    )}
                  </div>
                </div>

                {order.status !== 'CANCELLED' && (
                  <div className="grid grid-cols-5 gap-2 py-5">
                    {STEPS.map((step, idx) => {
                      const reached = idx <= currentIdx;
                      return (
                        <div key={step} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full ${reached ? 'bg-[#D97706]' : 'bg-[#EFEAE2]'}`}
                          />
                          <p
                            className={`text-[11px] font-medium ${
                              reached ? 'text-[#1C1917]' : 'text-[#78716C]'
                            }`}
                          >
                            {STATUS_LABELS[step]}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-col gap-4 pt-2 sm:flex-row sm:items-end sm:justify-between">
                  <ul className="space-y-1 text-xs text-[#57534E]">
                    {order.items.map((item) => (
                      <li key={item.dishId}>
                        <span className="font-medium text-[#1C1917] tabular-nums">{item.quantity}×</span>{' '}
                        {item.dishName} <span className="font-mono">({item.dishId})</span> ·{' '}
                        <span className="tabular-nums">₹{item.unitPrice * item.quantity}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="text-right text-sm font-semibold text-[#1C1917] tabular-nums">
                    Total ₹{order.total}
                    {order.budgetConfirmed && (
                      <span className="block text-[11px] font-normal text-[#57534E]">
                        Confirmed above ₹2,000 threshold
                      </span>
                    )}
                  </div>
                </div>

                {order.events.length > 0 && (
                  <div className="mt-4 border-t border-[#E7E2D9] pt-3">
                    <p className="text-xs font-medium text-[#57534E]">Timeline</p>
                    <ul className="mt-1.5 space-y-1 text-xs text-[#57534E]">
                      {order.events.map((ev) => (
                        <li key={ev.id}>
                          <span className="font-medium text-[#1C1917]">{STATUS_LABELS[ev.status]}</span>
                          {ev.note ? ` — ${ev.note}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
