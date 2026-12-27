import { useState, useEffect, useRef } from 'react';
import { Send, ChevronDown, ChevronRight, ShoppingBag } from 'lucide-react';
import type { Cart, ChatMessage, ToolCallTrace, UserProfile } from '../types.ts';
import { apiRequest } from '../api.ts';

interface GenieViewProps {
  user: UserProfile | null;
  token: string | null;
  initialPrompt?: string;
  onConsumePrompt?: () => void;
  onCartChange: (cart: Cart) => void;
  onOpenCart: () => void;
  onGoToProfile: () => void;
}

const STARTER_PROMPTS = [
  'Order something spicy under 300 that arrives in 30 minutes, no peanuts',
  'Order from Spice House 7, whatever they recommend',
  'Order 10 paneer biryanis for the office',
  'Get me a light jain lunch',
  'A dessert under 150',
];

export function GenieView({
  user,
  token,
  initialPrompt,
  onConsumePrompt,
  onCartChange,
  onOpenCart,
  onGoToProfile,
}: GenieViewProps) {
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt);
      onConsumePrompt?.();
    }
  }, [initialPrompt, onConsumePrompt]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  async function sendMessage(textRaw?: string) {
    const text = (textRaw ?? input).trim();
    if (!text || !token) return;
    setInput('');
    setError(null);
    setLoading(true);

    const tempUserMsg: ChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const res = await apiRequest<{
        conversationId: string;
        message: ChatMessage;
        toolCalls: ToolCallTrace[];
        latencyMs: number;
        estimatedCostUsd: number;
        model: string;
        cart: Cart;
      }>('/api/genie/chat', {
        method: 'POST',
        token,
        body: { conversationId, message: text },
      });
      setConversationId(res.conversationId);
      setMessages((prev) => [...prev, res.message]);
      onCartChange(res.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Genie could not complete that turn.');
    } finally {
      setLoading(false);
    }
  }

  function startNewChat() {
    setConversationId(undefined);
    setMessages([]);
    setError(null);
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-[#E7E2D9] bg-white p-10 text-center">
        <h1 className="text-3xl font-bold text-[#1C1917]">Meet Genie</h1>
        <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
          Sign in to start multi-turn conversational ordering backed by your personal diet, allergen exclusions, city, and budget confirmation guardrails.
        </p>
        <button
          type="button"
          onClick={onGoToProfile}
          className="mt-6 rounded-lg bg-[#D97706] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309]"
        >
          Sign in or create account
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-4">
        <div className="rounded-xl border border-[#E7E2D9] bg-white p-6">
          <h1 className="text-2xl font-bold text-[#1C1917]">Genie assistant</h1>
          <p className="mt-2 text-sm text-[#57534E]">
            Active safety profile applied to every tool call:
          </p>
          <dl className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <dt className="text-[#57534E]">City</dt>
              <dd className="font-medium text-[#1C1917]">{user.city}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#57534E]">Diet</dt>
              <dd className="font-medium capitalize text-[#1C1917]">{user.diet}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#57534E]">Blocked allergens</dt>
              <dd className="font-medium text-[#1C1917]">
                {user.allergens.length > 0 ? user.allergens.join(', ') : 'None'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#57534E]">Confirmation threshold</dt>
              <dd className="font-medium text-[#1C1917] tabular-nums">₹2,000</dd>
            </div>
          </dl>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={onOpenCart}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E7E2D9] px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#FAF8F5]"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Open cart</span>
            </button>
            <button
              type="button"
              onClick={startNewChat}
              className="rounded-lg border border-[#E7E2D9] px-3 py-2 text-xs font-medium text-[#57534E] hover:bg-[#FAF8F5] hover:text-[#1C1917]"
            >
              Reset chat
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#E7E2D9] bg-white p-6">
          <h2 className="text-sm font-semibold text-[#1C1917]">Try a scenario</h2>
          <div className="mt-3 space-y-2">
            {STARTER_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => void sendMessage(p)}
                disabled={loading}
                className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-left text-xs text-[#1C1917] transition-colors hover:border-[#D97706] hover:bg-white disabled:opacity-50"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex h-[640px] flex-col rounded-xl border border-[#E7E2D9] bg-white lg:col-span-8">
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <p className="font-display text-2xl font-semibold text-[#1C1917]">
                What would you like to eat today?
              </p>
              <p className="mt-2 max-w-md text-sm text-[#57534E]">
                Ask naturally in English. Genie calls the 8 official commerce tools, blocks allergens, neutralizes prompt injections, and always confirms orders before placing them.
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#1C1917] text-white'
                    : 'border border-[#E7E2D9] bg-[#FAF8F5] text-[#1C1917]'
                }`}
              >
                {msg.content}
              </div>

              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div className="mt-2 w-full max-w-[85%] space-y-1.5">
                  {msg.toolCalls.map((tc) => {
                    const key = `${msg.id}-${tc.id}`;
                    const open = Boolean(expandedTools[key]);
                    return (
                      <div key={key} className="rounded-lg border border-[#E7E2D9] bg-white text-xs">
                        <button
                          type="button"
                          onClick={() => setExpandedTools((prev) => ({ ...prev, [key]: !prev[key] }))}
                          className="flex w-full items-center justify-between px-3 py-2 text-left"
                        >
                          <span className="flex items-center gap-1.5 font-mono text-[#1C1917]">
                            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            {tc.name}
                          </span>
                          <span className="tabular-nums text-[#57534E]">
                            {tc.error ? 'blocked/error' : `${tc.durationMs} ms`}
                          </span>
                        </button>
                        {open && (
                          <div className="space-y-2 border-t border-[#E7E2D9] bg-[#FAF8F5] p-3 font-mono text-[11px] overflow-x-auto">
                            <div>
                              <span className="text-[#57534E]">args: </span>
                              <pre className="whitespace-pre-wrap">{JSON.stringify(tc.arguments, null, 2)}</pre>
                            </div>
                            <div>
                              <span className="text-[#57534E]">result: </span>
                              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap">
                                {JSON.stringify(tc.result, null, 2)}
                              </pre>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <p className="text-xs text-[#57534E]">Genie is checking restaurants, safety rules, and cart...</p>
          )}
          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
              {error}
            </p>
          )}
          <div ref={scrollEndRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex items-center gap-2 border-t border-[#E7E2D9] p-4"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask for spicy veg dinner under ₹350, or confirm your order..."
            className="flex-1 rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-4 py-2.5 text-sm outline-none focus:border-[#D97706] focus:bg-white"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#B45309] disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="h-4 w-4" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
