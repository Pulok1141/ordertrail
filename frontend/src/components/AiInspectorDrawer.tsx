import React from "react";
import { X, ShieldAlert, Cpu, Sparkles, Database, CheckCircle2, AlertCircle } from "lucide-react";
import type { AiConfig, AiProviderName, AnalyticsOverview, OrderSnapshot } from "../lib/api";

interface Props {
  open: boolean;
  onClose: () => void;
  order: OrderSnapshot | null;
  analytics: AnalyticsOverview | null;
  aiConfig: AiConfig | null;
  onUpdateAiConfig: (provider: AiProviderName, model?: string) => Promise<void>;
}

const PROVIDER_LABELS: Record<AiProviderName, string> = {
  mock: "Mock ($0 Offline)",
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  ollama: "Local Ollama",
};

export const AiInspectorDrawer: React.FC<Props> = ({
  open,
  onClose,
  order,
  analytics,
  aiConfig,
  onUpdateAiConfig,
}) => {
  if (!open) return null;

  const activeProvider: AiProviderName = aiConfig?.provider || "mock";
  const modelsForProvider = aiConfig?.available_models[activeProvider] || [];
  const keyConfigured = aiConfig?.configured_keys[activeProvider] ?? true;

  return (
    <div
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l shadow-2xl"
      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-color)" }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: "var(--border-color)" }}
      >
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-indigo-500" />
          <h2 className="text-sm font-bold">AI Model & Event Inspector</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Live AI Model Provider Switcher */}
      {aiConfig && (
        <div
          className="space-y-2 border-b p-3 text-xs"
          style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
        >
          <div className="flex items-center justify-between">
            <span className="font-bold uppercase tracking-wider text-slate-500">
              Extraction Model
            </span>
            {keyConfigured ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> Ready
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3 w-3" /> Set API key in .env (uses safe fallback)
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={activeProvider}
              onChange={(e) => {
                const nextProv = e.target.value as AiProviderName;
                const firstModel = aiConfig.available_models[nextProv]?.[0];
                onUpdateAiConfig(nextProv, firstModel);
              }}
              className="rounded-lg border px-2 py-1.5 text-xs font-semibold outline-none"
              style={{
                borderColor: "var(--border-color)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              {(Object.keys(PROVIDER_LABELS) as AiProviderName[]).map((prov) => (
                <option key={prov} value={prov}>
                  {PROVIDER_LABELS[prov]}
                </option>
              ))}
            </select>

            <select
              value={aiConfig.model}
              onChange={(e) => onUpdateAiConfig(activeProvider, e.target.value)}
              className="rounded-lg border px-2 py-1.5 font-mono-tabular text-xs outline-none"
              style={{
                borderColor: "var(--border-color)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              {modelsForProvider.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {analytics && (
        <div
          className="grid grid-cols-3 gap-2 border-b p-3 text-center"
          style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
        >
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--bg-surface)" }}>
            <div className="text-[10px] uppercase text-slate-400">Active Engine</div>
            <div className="font-mono-tabular truncate text-xs font-bold text-indigo-600 dark:text-indigo-400">
              {analytics.ai_provider}
            </div>
          </div>
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--bg-surface)" }}>
            <div className="flex items-center justify-center gap-1 text-[10px] uppercase text-slate-400">
              <Sparkles className="h-3 w-3 text-emerald-500" /> Eval Cases
            </div>
            <div className="font-mono-tabular text-xs font-bold">{analytics.eval_cases_captured}</div>
          </div>
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--bg-surface)" }}>
            <div className="flex items-center justify-center gap-1 text-[10px] uppercase text-slate-400">
              <ShieldAlert className="h-3 w-3 text-rose-500" /> Blocked
            </div>
            <div className="font-mono-tabular text-xs font-bold text-rose-600 dark:text-rose-400">
              {analytics.security_blocks}
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
          <Database className="h-3.5 w-3.5" />
          Append-Only Events ({order?.timeline.length ?? 0})
        </div>

        {order?.timeline
          .slice()
          .reverse()
          .map((ev) => (
            <div
              key={ev.event_id}
              className="rounded-xl border p-2.5 text-xs"
              style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="font-mono-tabular font-bold text-indigo-600 dark:text-indigo-400">
                  v{ev.version} · {ev.event_type}
                </span>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium dark:bg-slate-700">
                  {ev.actor}
                </span>
              </div>
              {ev.inspector && (
                <pre className="mt-1.5 max-h-44 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-[10px] text-emerald-300">
                  {JSON.stringify(ev.inspector, null, 2)}
                </pre>
              )}
            </div>
          ))}
      </div>
    </div>
  );
};
