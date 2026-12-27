import { useState, useEffect, useCallback } from 'react';
import { Copy, Check, KeyRound, Trash2, Play, LogOut } from 'lucide-react';
import type { ApiToken, DatasetSummary, DietPreference, UserProfile } from '../types.ts';
import { ALLERGEN_OPTIONS, MCP_TOOLS } from '../types.ts';
import { apiRequest } from '../api.ts';

interface ProfileViewProps {
  summary: DatasetSummary | null;
  user: UserProfile | null;
  token: string | null;
  onAuth: (user: UserProfile, sessionToken: string) => void;
  onLogout: () => void;
  onUserUpdated: (user: UserProfile) => void;
}

const DEFAULT_ARGS_BY_TOOL: Record<string, string> = {
  search_restaurants: JSON.stringify({ query: 'Spice House 7', city: 'Bengaluru' }, null, 2),
  get_restaurant_menu: JSON.stringify({ restaurantId: 'R001' }, null, 2),
  search_dishes: JSON.stringify({ query: 'biryani', city: 'Bengaluru', maxPrice: 350 }, null, 2),
  manage_cart: JSON.stringify({ action: 'add', dishId: 'D0001', quantity: 1 }, null, 2),
  preview_order: JSON.stringify({}, null, 2),
  place_order: JSON.stringify({ budgetConfirmed: false }, null, 2),
  cancel_order: JSON.stringify({ orderId: 'TWG-000000', reason: 'Demo cancellation' }, null, 2),
  get_order_status: JSON.stringify({}, null, 2),
};

export function ProfileView({
  summary,
  user,
  token,
  onAuth,
  onLogout,
  onUserUpdated,
}: ProfileViewProps) {
  const [authTab, setAuthTab] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Profile form
  const [pName, setPName] = useState('');
  const [pDiet, setPDiet] = useState<DietPreference>('veg');
  const [pCity, setPCity] = useState('Bengaluru');
  const [pAddress, setPAddress] = useState('');
  const [pBudget, setPBudget] = useState('');
  const [pAllergens, setPAllergens] = useState<string[]>([]);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  // Bearer tokens & MCP Inspector
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [newTokenName, setNewTokenName] = useState('College Demo MCP Token');
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [selectedTool, setSelectedTool] = useState<string>('get_restaurant_menu');
  const [toolArgsJson, setToolArgsJson] = useState<string>(DEFAULT_ARGS_BY_TOOL.get_restaurant_menu);
  const [toolResult, setToolResult] = useState<string | null>(null);
  const [toolLatency, setToolLatency] = useState<number | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);
  const [toolRunning, setToolRunning] = useState(false);

  useEffect(() => {
    if (user) {
      setPName(user.name);
      setPDiet(user.diet);
      setPCity(user.city);
      setPAddress(user.defaultAddress);
      setPBudget(user.budgetCap ? String(user.budgetCap) : '');
      setPAllergens(user.allergens);
    }
  }, [user]);

  const loadTokens = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiRequest<{ tokens: ApiToken[] }>('/api/tokens', { token });
      setTokens(res.tokens);
    } catch {
      // Ignore silent refresh failure
    }
  }, [token]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const path = authTab === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body =
        authTab === 'signup'
          ? { email, name, password, city: 'Bengaluru', diet: 'veg', allergens: [] }
          : { email, password };
      const res = await apiRequest<{ user: UserProfile; sessionToken: string }>(path, {
        method: 'POST',
        body,
      });
      onAuth(res.user, res.sessionToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setProfileMsg(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/profile', {
        method: 'PUT',
        token,
        body: {
          name: pName,
          diet: pDiet,
          city: pCity,
          defaultAddress: pAddress,
          allergens: pAllergens,
          budgetCap: pBudget.trim() ? Number(pBudget) : null,
        },
      });
      onUserUpdated(res.user);
      setProfileMsg('Profile saved. Genie and MCP tools now enforce these preferences.');
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : 'Could not update profile.');
    }
  }

  async function handleCreateToken() {
    if (!token) return;
    try {
      const res = await apiRequest<{ rawToken: string; token: ApiToken }>('/api/tokens', {
        method: 'POST',
        token,
        body: { name: newTokenName },
      });
      setRevealedToken(res.rawToken);
      setTokens((prev) => [res.token, ...prev]);
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Token generation failed.');
    }
  }

  async function handleRevokeToken(tokenId: string) {
    if (!token) return;
    await apiRequest(`/api/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
      token,
    });
    await loadTokens();
  }

  async function handleRunTool() {
    if (!token) return;
    setToolRunning(true);
    setToolError(null);
    setToolResult(null);
    setToolLatency(null);
    try {
      const parsed = JSON.parse(toolArgsJson || '{}') as Record<string, unknown>;
      const res = await apiRequest<{ ok: boolean; durationMs: number; result?: unknown; error?: string }>(
        '/api/mcp/call',
        {
          method: 'POST',
          token,
          body: { name: selectedTool, arguments: parsed },
        },
      );
      setToolLatency(res.durationMs);
      setToolResult(JSON.stringify(res.result ?? res, null, 2));
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'MCP tool execution failed.');
    } finally {
      setToolRunning(false);
    }
  }

  function copyCurl() {
    const bearer = revealedToken ?? '<YOUR_BEARER_TOKEN>';
    const snippet = `curl -X POST ${window.location.origin}/mcp \\
  -H "Authorization: Bearer ${bearer}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
    void navigator.clipboard.writeText(snippet);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md space-y-6 rounded-2xl border border-[#E7E2D9] bg-white p-8">
        <div>
          <h1 className="text-3xl font-bold text-[#1C1917]">Account &amp; MCP access</h1>
          <p className="mt-1 text-sm text-[#57534E]">
            Create a profile to save allergens, order food, and generate per-user bearer tokens for <code className="font-mono">/mcp</code>.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#EFEAE2] p-1">
          <button
            type="button"
            onClick={() => setAuthTab('signup')}
            className={`rounded-md py-1.5 text-xs font-medium ${
              authTab === 'signup' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E]'
            }`}
          >
            Sign up
          </button>
          <button
            type="button"
            onClick={() => setAuthTab('login')}
            className={`rounded-md py-1.5 text-xs font-medium ${
              authTab === 'login' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E]'
            }`}
          >
            Log in
          </button>
        </div>

        <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-4">
          {authTab === 'signup' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="auth-name">
                Full name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
            />
          </div>
          {authError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {authError}
            </p>
          )}
          <button
            type="submit"
            disabled={authBusy}
            className="w-full rounded-lg bg-[#D97706] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#B45309] disabled:opacity-50"
          >
            {authBusy ? 'Please wait...' : authTab === 'signup' ? 'Create account' : 'Log in'}
          </button>
        </form>

        {summary && summary.storageMode === 'json_fallback' && (
          <p className="text-xs text-[#57534E]">
            Running in read-only JSON catalog fallback mode until <code className="font-mono">DATABASE_URL</code> is configured in Settings → Secrets.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-[#1C1917]">Profile &amp; MCP Inspector</h1>
          <p className="mt-1 text-sm text-[#57534E]">
            {user.email} · {summary?.storageMode === 'postgresql' ? 'PostgreSQL connected' : 'JSON fallback active'}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-[#E7E2D9] bg-white px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#1C1917]"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>

      {/* Dietary & Safety Profile */}
      <form onSubmit={(e) => void handleSaveProfile(e)} className="grid grid-cols-1 gap-5 rounded-xl border border-[#E7E2D9] bg-white p-6 md:grid-cols-2">
        <div className="md:col-span-2">
          <h2 className="text-lg font-semibold text-[#1C1917]">Dietary &amp; allergen guardrails</h2>
          <p className="mt-0.5 text-xs text-[#57534E]">
            Automatically enforced across Genie conversations, cart previews, and all 8 MCP tools.
          </p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="p-name">Name</label>
          <input
            id="p-name"
            type="text"
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="p-city">City</label>
          <select
            id="p-city"
            value={pCity}
            onChange={(e) => setPCity(e.target.value)}
            className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
          >
            {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="p-diet">Diet</label>
          <select
            id="p-diet"
            value={pDiet}
            onChange={(e) => setPDiet(e.target.value as DietPreference)}
            className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
          >
            <option value="veg">Vegetarian</option>
            <option value="jain">Jain-friendly</option>
            <option value="nonveg">Non-veg allowed</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="p-budget">
            Personal budget cap (₹, optional)
          </label>
          <input
            id="p-budget"
            type="number"
            min={50}
            value={pBudget}
            onChange={(e) => setPBudget(e.target.value)}
            placeholder="e.g. 500"
            className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm tabular-nums outline-none focus:border-[#D97706] focus:bg-white"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-medium text-[#57534E]" htmlFor="p-address">
            Default delivery address
          </label>
          <input
            id="p-address"
            type="text"
            value={pAddress}
            onChange={(e) => setPAddress(e.target.value)}
            placeholder="e.g. 42 Indiranagar 100ft Rd, Bengaluru"
            className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-sm outline-none focus:border-[#D97706] focus:bg-white"
          />
        </div>
        <div className="md:col-span-2">
          <p className="mb-2 text-xs font-medium text-[#57534E]">Restricted allergens</p>
          <div className="flex flex-wrap gap-2">
            {ALLERGEN_OPTIONS.map((a) => {
              const active = pAllergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() =>
                    setPAllergens((prev) =>
                      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                    )
                  }
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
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
        </div>
        <div className="flex items-center justify-between gap-4 md:col-span-2">
          <p className="text-xs text-emerald-700">{profileMsg ?? ''}</p>
          <button
            type="submit"
            className="rounded-lg bg-[#D97706] px-5 py-2 text-sm font-medium text-white hover:bg-[#B45309] whitespace-nowrap"
          >
            Save profile
          </button>
        </div>
      </form>

      {/* Per-user Bearer Tokens */}
      <section className="rounded-xl border border-[#E7E2D9] bg-white p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#1C1917]">
              <KeyRound className="h-4 w-4 text-[#D97706]" />
              <span>MCP Bearer Tokens</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#57534E]">
              Tokens are stored as SHA-256 hashes on the server and authenticate remote clients at <code className="font-mono">POST /mcp</code>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newTokenName}
              onChange={(e) => setNewTokenName(e.target.value)}
              placeholder="Token label"
              className="rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-xs outline-none focus:border-[#D97706]"
            />
            <button
              type="button"
              onClick={() => void handleCreateToken()}
              className="rounded-lg bg-[#1C1917] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#292524] whitespace-nowrap"
            >
              Generate token
            </button>
          </div>
        </div>

        {revealedToken && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs">
            <p className="font-semibold text-amber-950">Copy your new token now (shown once):</p>
            <code className="mt-1.5 block break-all font-mono text-[11px] text-[#1C1917]">
              {revealedToken}
            </code>
          </div>
        )}

        {tokens.length > 0 && (
          <div className="divide-y divide-[#E7E2D9] border-t border-[#E7E2D9]">
            {tokens.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-3 text-xs">
                <div>
                  <p className="font-medium text-[#1C1917]">
                    {t.name} <span className="font-mono text-[#78716C]">{t.prefix}</span>
                  </p>
                  <p className="text-[#57534E]">
                    {t.revokedAt ? 'Revoked' : t.lastUsedAt ? `Last used ${new Date(t.lastUsedAt).toLocaleString()}` : 'Active · not yet used'}
                  </p>
                </div>
                {!t.revokedAt && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeToken(t.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E7E2D9] px-2.5 py-1 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Revoke</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Dedicated MCP Inspector */}
      <section className="rounded-xl border border-[#E7E2D9] bg-white p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#1C1917]">MCP Inspector (8 registered tools)</h2>
            <p className="mt-0.5 text-xs text-[#57534E]">
              Execute any of the 8 Streamable HTTP MCP tools under your authenticated user safety profile.
            </p>
          </div>
          <button
            type="button"
            onClick={copyCurl}
            className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-[#E7E2D9] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#FAF8F5]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied curl' : 'Copy /mcp curl'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {MCP_TOOLS.map((tool) => (
            <button
              key={tool}
              type="button"
              onClick={() => {
                setSelectedTool(tool);
                setToolArgsJson(DEFAULT_ARGS_BY_TOOL[tool] ?? '{}');
                setToolResult(null);
                setToolError(null);
              }}
              className={`rounded-md border px-2.5 py-1.5 font-mono text-xs transition-colors ${
                selectedTool === tool
                  ? 'border-[#D97706] bg-[#FEF3C7] text-[#92400E]'
                  : 'border-[#E7E2D9] bg-[#FAF8F5] text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {tool}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#57534E]" htmlFor="mcp-args">
              Arguments (JSON)
            </label>
            <textarea
              id="mcp-args"
              rows={8}
              value={toolArgsJson}
              onChange={(e) => setToolArgsJson(e.target.value)}
              className="w-full rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] p-3 font-mono text-xs outline-none focus:border-[#D97706] focus:bg-white"
            />
            <button
              type="button"
              disabled={toolRunning}
              onClick={() => void handleRunTool()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-4 py-2 text-xs font-medium text-white hover:bg-[#B45309] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{toolRunning ? 'Executing...' : `Call ${selectedTool}`}</span>
            </button>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#57534E]">Response</span>
              {toolLatency !== null && (
                <span className="font-mono text-[#57534E] tabular-nums">{toolLatency} ms</span>
              )}
            </div>
            {toolError ? (
              <pre className="h-48 overflow-auto rounded-lg border border-red-200 bg-red-50 p-3 font-mono text-xs text-red-800 whitespace-pre-wrap">
                {toolError}
              </pre>
            ) : (
              <pre className="h-48 overflow-auto rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] p-3 font-mono text-xs text-[#1C1917] whitespace-pre-wrap">
                {toolResult ?? 'Select a tool and click Call to inspect live output.'}
              </pre>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
