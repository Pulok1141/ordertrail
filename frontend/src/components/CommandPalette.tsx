import React, { useMemo, useState } from "react";
import { Search, Languages, Moon, Terminal, Plus, X, ArrowRight } from "lucide-react";
import type { ConversationSummary } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface Props {
  open: boolean;
  onClose: () => void;
  conversations: ConversationSummary[];
  onSelectConversation: (id: string) => void;
  onToggleTheme: () => void;
  onToggleInspector: () => void;
  onOpenNewChat: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  open,
  onClose,
  conversations,
  onSelectConversation,
  onToggleTheme,
  onToggleInspector,
  onOpenNewChat,
}) => {
  const { t, toggleLang, formatBDT } = useI18n();
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) =>
      `${c.customer_name} ${c.order_number} ${c.address || ""} ${c.customer_phone || ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [conversations, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-20 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-color)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 border-b px-4 py-3"
          style={{ borderColor: "var(--border-color)" }}
        >
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("app.searchPlaceholder")}
            className="w-full bg-transparent text-sm outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Quick Actions
          </div>
          <div className="mb-2 space-y-0.5">
            <button
              type="button"
              onClick={() => {
                toggleLang();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Languages className="h-4 w-4 text-indigo-500" />
                {t("language.toggleLabel")} (বাংলা ↔ EN)
              </span>
              <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
                Alt+L
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleInspector();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-emerald-500" />
                Toggle AI Inspector Drawer
              </span>
              <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
                I
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleTheme();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Moon className="h-4 w-4 text-amber-500" />
                Switch Light / Dark Theme
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNewChat();
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-indigo-500" />
                New Customer Conversation
              </span>
            </button>
          </div>

          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Conversations ({filtered.length})
          </div>
          <div className="space-y-0.5">
            {filtered.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelectConversation(c.id);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <div>
                  <div className="font-medium">
                    {c.customer_name}{" "}
                    <span className="font-mono-tabular text-xs text-slate-400">
                      #{c.order_number}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {c.address || "No address"} • {t(`status.${c.status}`)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular text-xs font-semibold">
                    {formatBDT(c.total_bdt)}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
