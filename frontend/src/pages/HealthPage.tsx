import { useEffect, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Database, RefreshCw, ShieldCheck } from "lucide-react";
import { getApiBaseUrl, omniverseApi } from "../api/client";
import type { HealthResponse } from "../types/media";

export function HealthPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [wakingStatus, setWakingStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apiEndpoint = getApiBaseUrl() || (typeof window !== "undefined" ? window.location.origin : "relative");

  const runCheck = async () => {
    setLoading(true);
    setError(null);
    setWakingStatus(null);
    try {
      const res = await omniverseApi.getHealth((info) => {
        setWakingStatus(
          `Backend is waking up (${info.reason}) — retrying (${info.attempt}/${info.maxAttempts})...`
        );
      });
      setHealth(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run health diagnostics.");
    } finally {
      setLoading(false);
      setWakingStatus(null);
    }
  };

  useEffect(() => {
    void runCheck();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
        <div className="flex items-center gap-2.5">
          <Activity className="h-5 w-5 text-cyan-400" />
          <div>
            <h2 className="text-sm font-bold text-slate-100">System Diagnostics</h2>
            <p className="text-xs text-slate-400">
              Google Sheets brain, KPI integrity, B9/F/G formula safety &amp; capacity
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={runCheck}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-cyan-500/40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-cyan-400" : ""}`} />
          <span>Run Check</span>
        </button>
      </div>

      {wakingStatus && (
        <div className="rounded-2xl border border-cyan-500/35 bg-cyan-950/40 p-3 text-xs text-cyan-200">
          {wakingStatus}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/60 p-4 text-xs text-rose-200">
          {error}
        </div>
      )}

      {health && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Connection Status */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                <Database className="h-4 w-4 text-cyan-400" />
                Google Sheets Link
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                  health.status === "healthy"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : health.status === "degraded"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-rose-500/15 text-rose-300"
                }`}
              >
                {health.status}
              </span>
            </div>

            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">API Endpoint</dt>
                <dd className="truncate font-mono text-[11px] text-cyan-300">{apiEndpoint}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Connected</dt>
                <dd className="font-semibold text-slate-200">
                  {health.sheet.connected ? "Yes" : "No"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Spreadsheet ID</dt>
                <dd className="truncate font-mono text-[11px] text-slate-300">
                  {health.sheet.spreadsheet_id}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Tab</dt>
                <dd className="font-semibold text-slate-200">{health.sheet.tab_name}</dd>
              </div>
              {health.sheet.credential_source && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Credential Source</dt>
                  <dd className="truncate font-mono text-[11px] text-slate-300">
                    {health.sheet.credential_source}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Latency</dt>
                <dd className="font-semibold text-cyan-300 tabular-nums">
                  {health.sheet.latency_ms !== null ? `${health.sheet.latency_ms} ms` : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Auth Middleware</dt>
                <dd className="font-semibold text-slate-200">
                  {health.auth_enabled ? "Enabled" : "Disabled (Personal)"}
                </dd>
              </div>
              {health.sheet.error && (
                <div className="space-y-1.5 rounded-xl border border-rose-500/30 bg-rose-950/40 p-2.5 text-[11px] text-rose-200">
                  <div className="font-medium">{health.sheet.error}</div>
                  {health.sheet.diagnostic_hint && (
                    <div className="text-amber-200/95">
                      Next step: {health.sheet.diagnostic_hint}
                    </div>
                  )}
                </div>
              )}
            </dl>
          </div>

          {/* Formula Integrity */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Formula &amp; KPI Protection
            </div>

            <div className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
                <span className="text-slate-300">B9 Poster MAP/REGEX Formula</span>
                <span className="flex items-center gap-1 font-semibold">
                  {health.formulas.b9_valid ? (
                    <span className="flex items-center gap-1 text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Valid ({health.formulas.b9_regex_rules_count} rules)
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-rose-300">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Missing/Invalid
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
                <span className="text-slate-300">F/G Progress &amp; Sparklines</span>
                <span className="font-semibold">
                  {health.formulas.fg_healthy ? (
                    <span className="text-emerald-300">All Populated Rows Healthy</span>
                  ) : (
                    <span className="text-amber-300">
                      Missing on rows: {health.formulas.rows_missing_fg.join(", ") || "Row 9"}
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
                <span className="text-slate-300">KPI Cells (A5:J5)</span>
                <span className="font-semibold">
                  {health.kpis.valid ? (
                    <span className="text-emerald-300">Valid</span>
                  ) : (
                    <span className="text-amber-300">
                      Check: {health.kpis.missing_or_invalid.join(", ")}
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
