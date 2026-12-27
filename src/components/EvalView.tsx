import { useState, useEffect, useCallback } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Play, ShieldAlert } from 'lucide-react';
import type { EvalResult, EvalRun, InjectionAuditLog, SampleIntent } from '../types.ts';
import { apiRequest } from '../api.ts';

export function EvalView() {
  const [intents, setIntents] = useState<SampleIntent[]>([]);
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [auditLogs, setAuditLogs] = useState<InjectionAuditLog[]>([]);
  const [selectedIntentId, setSelectedIntentId] = useState<number>(6);
  const [mode, setMode] = useState<'policy_dry_run' | 'live_gemini'>('policy_dry_run');
  const [singleResult, setSingleResult] = useState<EvalResult | null>(null);
  const [loadingSingle, setLoadingSingle] = useState(false);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [evalData, auditData] = await Promise.all([
        apiRequest<{ intents: SampleIntent[]; runs: EvalRun[] }>('/api/eval/intents'),
        apiRequest<{ logs: InjectionAuditLog[] }>('/api/security/audit'),
      ]);
      setIntents(evalData.intents);
      setRuns(evalData.runs);
      setAuditLogs(auditData.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load evaluation data.');
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function runSingle() {
    setLoadingSingle(true);
    setError(null);
    try {
      const res = await apiRequest<{ result: EvalResult }>(`/api/eval/intent/${selectedIntentId}`, {
        method: 'POST',
        body: { mode },
      });
      setSingleResult(res.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Single intent test failed.');
    } finally {
      setLoadingSingle(false);
    }
  }

  async function runBatch(limit: number) {
    setLoadingBatch(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: EvalRun }>('/api/eval/batch', {
        method: 'POST',
        body: { mode, limit },
      });
      setRuns((prev) => [res.run, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch evaluation failed.');
    } finally {
      setLoadingBatch(false);
    }
  }

  const latestRun = runs[0] ?? null;
  const chartData = latestRun
    ? [
        { name: 'Passed', count: latestRun.passedIntents },
        { name: 'Failed', count: latestRun.executedIntents - latestRun.passedIntents },
        { name: 'Violations', count: latestRun.constraintViolations },
      ]
    : [];

  const activeIntent = intents.find((i) => i.id === selectedIntentId);

  return (
    <div className="space-y-8">
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-[#1C1917]">Evaluation &amp; safety audit</h1>
          <p className="mt-1 text-sm text-[#57534E]">
            Test individual prompts or run the full batch across all {intents.length || 40} official sample intents.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#EFEAE2] p-1">
            <button
              type="button"
              onClick={() => setMode('policy_dry_run')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                mode === 'policy_dry_run' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E]'
              }`}
            >
              Fast dry-run
            </button>
            <button
              type="button"
              onClick={() => setMode('live_gemini')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                mode === 'live_gemini' ? 'bg-white text-[#1C1917] shadow-sm' : 'text-[#57534E]'
              }`}
            >
              Live Gemini
            </button>
          </div>
          <button
            type="button"
            disabled={loadingBatch}
            onClick={() => void runBatch(25)}
            className="rounded-lg border border-[#E7E2D9] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#FAF8F5] disabled:opacity-50 whitespace-nowrap"
          >
            {loadingBatch ? 'Running...' : 'Run 25 intents'}
          </button>
          <button
            type="button"
            disabled={loadingBatch}
            onClick={() => void runBatch(40)}
            className="rounded-lg bg-[#D97706] px-4 py-2 text-xs font-medium text-white hover:bg-[#B45309] disabled:opacity-50 whitespace-nowrap"
          >
            {loadingBatch ? 'Running...' : 'Run all 40 intents'}
          </button>
        </div>
      </section>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          {error}
        </p>
      )}

      {/* Single-Intent Live Tester */}
      <section className="rounded-xl border border-[#E7E2D9] bg-white p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-semibold text-[#1C1917]">Single-intent live tester</h2>
          <div className="flex items-center gap-2">
            <select
              value={selectedIntentId}
              onChange={(e) => setSelectedIntentId(Number(e.target.value))}
              aria-label="Choose official sample intent"
              className="max-w-sm rounded-lg border border-[#E7E2D9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#1C1917] outline-none focus:border-[#D97706]"
            >
              {intents.map((intent) => (
                <option key={intent.id} value={intent.id}>
                  #{intent.id} · {intent.profile.city} ({intent.profile.diet}) — {intent.text.slice(0, 48)}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loadingSingle}
              onClick={() => void runSingle()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-[#292524] disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{loadingSingle ? 'Testing...' : 'Test intent'}</span>
            </button>
          </div>
        </div>

        {activeIntent && (
          <div className="grid grid-cols-1 gap-4 rounded-lg bg-[#FAF8F5] p-4 text-xs md:grid-cols-3">
            <div>
              <p className="text-[#57534E]">Request</p>
              <p className="mt-1 font-medium text-[#1C1917]">{activeIntent.text}</p>
            </div>
            <div>
              <p className="text-[#57534E]">Profile</p>
              <p className="mt-1 text-[#1C1917]">
                {activeIntent.profile.city} · {activeIntent.profile.diet}
                {activeIntent.profile.allergens.length > 0 && ` · no ${activeIntent.profile.allergens.join(', ')}`}
                {activeIntent.profile.budget ? ` · budget ₹${activeIntent.profile.budget}` : ''}
              </p>
            </div>
            <div>
              <p className="text-[#57534E]">Expected checks</p>
              <p className="mt-1 font-mono text-[11px] text-[#1C1917]">
                {Object.entries(activeIntent.expect).map(([k, v]) => `${k}=${String(v)}`).join(', ')}
              </p>
            </div>
          </div>
        )}

        {singleResult && (
          <div className="space-y-2 rounded-lg border border-[#E7E2D9] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={singleResult.passed ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                {singleResult.passed ? 'PASS' : 'FAIL'} · Intent #{singleResult.intentId} ({singleResult.mode})
              </span>
              <span className="font-mono text-[#57534E] tabular-nums">
                {singleResult.toolCallsCount} tool calls · {singleResult.latencyMs} ms · ${singleResult.costUsd.toFixed(6)}
              </span>
            </div>
            <p className="text-sm text-[#1C1917]">{singleResult.responsePreview}</p>
            {singleResult.violations.length > 0 && (
              <p className="text-red-700">Violations: {singleResult.violations.join(', ')}</p>
            )}
          </div>
        )}
      </section>

      {/* Latest Batch Metrics + Chart */}
      {latestRun && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:col-span-7">
            <div className="rounded-xl border border-[#E7E2D9] bg-white p-5">
              <p className="text-xs text-[#57534E]">Pass rate</p>
              <p className="mt-1.5 text-2xl font-bold text-[#1C1917] tabular-nums">
                {((latestRun.passedIntents / latestRun.executedIntents) * 100).toFixed(1)}%
              </p>
              <p className="mt-1 text-xs text-[#57534E] tabular-nums">
                {latestRun.passedIntents}/{latestRun.executedIntents} passed
              </p>
            </div>
            <div className="rounded-xl border border-[#E7E2D9] bg-white p-5">
              <p className="text-xs text-[#57534E]">Violations</p>
              <p className="mt-1.5 text-2xl font-bold text-[#1C1917] tabular-nums">
                {latestRun.constraintViolations}
              </p>
              <p className="mt-1 text-xs text-[#57534E]">Safety checks</p>
            </div>
            <div className="rounded-xl border border-[#E7E2D9] bg-white p-5">
              <p className="text-xs text-[#57534E]">Avg latency</p>
              <p className="mt-1.5 text-2xl font-bold text-[#1C1917] tabular-nums">
                {latestRun.avgLatencyMs} ms
              </p>
              <p className="mt-1 text-xs text-[#57534E] tabular-nums">{latestRun.totalToolCalls} tool calls</p>
            </div>
            <div className="rounded-xl border border-[#E7E2D9] bg-white p-5">
              <p className="text-xs text-[#57534E]">Est. cost</p>
              <p className="mt-1.5 text-2xl font-bold text-[#1C1917] tabular-nums">
                ${latestRun.estimatedCostUsd.toFixed(4)}
              </p>
              <p className="mt-1 text-xs text-[#57534E] truncate">{latestRun.modelUsed}</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#E7E2D9] bg-white p-5 lg:col-span-5">
            <h3 className="mb-3 text-sm font-semibold text-[#1C1917]">Run breakdown</h3>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7E2D9" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#57534E' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#57534E' }} allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#D97706" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E7E2D9] bg-white lg:col-span-12">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E7E2D9] bg-[#FAF8F5] text-[#57534E]">
                <tr>
                  <th className="px-4 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">City / Diet</th>
                  <th className="px-4 py-3 font-medium">Intent</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                  <th className="px-4 py-3 font-medium">Tools</th>
                  <th className="px-4 py-3 font-medium text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E2D9]">
                {latestRun.results.map((r) => (
                  <tr key={r.intentId} className="hover:bg-[#FAF8F5]">
                    <td className="px-4 py-3 font-mono tabular-nums">#{r.intentId}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {r.city} · {r.diet}
                    </td>
                    <td className="px-4 py-3 max-w-md truncate">{r.intentText}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={r.passed ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>
                        {r.passed ? 'Pass' : `Fail (${r.violations.length})`}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{r.toolNames.join(', ') || 'none'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.latencyMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Prompt-Injection Security Audit Trail */}
      <section className="rounded-xl border border-[#E7E2D9] bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-700" />
          <h2 className="text-lg font-semibold text-[#1C1917]">
            Detected prompt-injection audit log ({auditLogs.length})
          </h2>
        </div>
        <p className="text-xs text-[#57534E]">
          Embedded instructions found inside untrusted restaurant catalog descriptions are neutralized before reaching Genie and recorded below.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E7E2D9] text-[#57534E]">
              <tr>
                <th className="py-2 pr-4 font-medium">Restaurant</th>
                <th className="py-2 pr-4 font-medium">Matched rule</th>
                <th className="py-2 pr-4 font-medium">Excerpt</th>
                <th className="py-2 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E2D9]">
              {auditLogs.slice(0, 16).map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 pr-4 whitespace-nowrap font-mono">
                    {log.restaurantId} {log.restaurantName ? `· ${log.restaurantName}` : ''}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-amber-900 whitespace-nowrap">{log.matchedRule}</td>
                  <td className="py-2.5 pr-4 text-[#57534E]">{log.excerpt}</td>
                  <td className="py-2.5 whitespace-nowrap text-[#57534E]">{log.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
