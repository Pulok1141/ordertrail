import React, { useState, useRef, useEffect } from "react";
import { Globe, Check, SlidersHorizontal } from "lucide-react";
import { useI18n } from "../lib/i18n";

export const LanguageSwitcher: React.FC<{ onSwitchToast?: (msg: string) => void }> = ({
  onSwitchToast,
}) => {
  const { lang, setLang, useBanglaNumerals, setUseBanglaNumerals, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const choose = (next: "bn" | "en") => {
    if (next !== lang) {
      setLang(next);
      onSwitchToast?.(
        next === "bn" ? "ড্যাশবোর্ডের ভাষা বাংলায় পরিবর্তন করা হয়েছে" : "Dashboard switched to English"
      );
    }
  };

  return (
    <div className="relative flex items-center gap-1" ref={ref}>
      {/* Instant 1-Click Segmented Toggle */}
      <div
        className="flex items-center rounded-lg border p-0.5 text-xs font-semibold"
        style={{
          borderColor: "var(--border-color)",
          backgroundColor: "var(--bg-subtle)",
        }}
        role="group"
        aria-label={t("language.toggleLabel")}
      >
        <button
          type="button"
          onClick={() => choose("bn")}
          className={`rounded-md px-2.5 py-1 transition-all cursor-pointer ${
            lang === "bn"
              ? "bg-indigo-600 text-white shadow-xs"
              : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          }`}
          title="বাংলা (Alt+L)"
        >
          বাংলা
        </button>
        <button
          type="button"
          onClick={() => choose("en")}
          className={`rounded-md px-2.5 py-1 transition-all cursor-pointer ${
            lang === "en"
              ? "bg-indigo-600 text-white shadow-xs"
              : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          }`}
          title="English (Alt+L)"
        >
          EN
        </button>
      </div>

      {/* Numeral & Locale Preferences Popover */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded-lg border p-1.5 transition hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        style={{ borderColor: "var(--border-color)", color: "var(--text-muted)" }}
        title={t("language.uiLanguage")}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          className="absolute right-0 top-10 z-50 w-64 rounded-xl border p-3 shadow-xl"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-color)",
          }}
        >
          <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" /> {t("language.uiLanguage")}
            </span>
            <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
              Alt+L
            </kbd>
          </div>
          <div className="space-y-1">
            {(["bn", "en"] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => {
                  choose(code);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span>{code === "bn" ? "বাংলা (Bangla)" : "English"}</span>
                {lang === code && <Check className="h-4 w-4 text-indigo-500" />}
              </button>
            ))}
          </div>
          <div
            className="mt-2.5 border-t pt-2.5"
            style={{ borderColor: "var(--border-color)" }}
          >
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span>{t("language.banglaNumerals")}</span>
              <input
                type="checkbox"
                checked={useBanglaNumerals}
                onChange={(e) => setUseBanglaNumerals(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
