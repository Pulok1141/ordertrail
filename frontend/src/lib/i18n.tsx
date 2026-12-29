import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import en from "../locales/en.json";
import bn from "../locales/bn.json";

export type UILang = "en" | "bn";
export type ReplyLang = "banglish" | "bn" | "en";

const DICTS: Record<UILang, Record<string, unknown>> = { en, bn };
const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBanglaDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function lookupTranslation(
  lang: UILang,
  key: string,
  params?: Record<string, string | number>
): string {
  const parts = key.split(".");
  let node: unknown = DICTS[lang];
  for (const p of parts) {
    if (node && typeof node === "object" && p in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[p];
    } else {
      node = undefined;
      break;
    }
  }
  let text = typeof node === "string" ? node : key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), String(v));
    }
  }
  return text;
}

interface I18nContextValue {
  lang: UILang;
  setLang: (lang: UILang) => void;
  toggleLang: () => void;
  useBanglaNumerals: boolean;
  setUseBanglaNumerals: (val: boolean) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  formatNumber: (n: number) => string;
  formatBDT: (n: number) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<UILang>(() => {
    try {
      const saved = localStorage.getItem("ordertrail_lang");
      return saved === "bn" ? "bn" : "en";
    } catch {
      return "en";
    }
  });

  const [useBanglaNumerals, setNumeralsState] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ordertrail_bn_numerals") === "true";
    } catch {
      return false;
    }
  });

  const setLang = useCallback((next: UILang) => {
    setLangState(next);
    try {
      localStorage.setItem("ordertrail_lang", next);
    } catch {
      // ignore storage errors
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === "en" ? "bn" : "en");
  }, [lang, setLang]);

  const setUseBanglaNumerals = useCallback((val: boolean) => {
    setNumeralsState(val);
    try {
      localStorage.setItem("ordertrail_bn_numerals", String(val));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => lookupTranslation(lang, key, params),
    [lang]
  );

  const formatNumber = useCallback(
    (n: number) => {
      const formatted = n.toLocaleString("en-IN");
      return useBanglaNumerals ? toBanglaDigits(formatted) : formatted;
    },
    [useBanglaNumerals]
  );

  const formatBDT = useCallback(
    (n: number) => `৳${formatNumber(n)}`,
    [formatNumber]
  );

  const value = useMemo(
    () => ({
      lang,
      setLang,
      toggleLang,
      useBanglaNumerals,
      setUseBanglaNumerals,
      t,
      formatNumber,
      formatBDT,
    }),
    [lang, setLang, toggleLang, useBanglaNumerals, setUseBanglaNumerals, t, formatNumber, formatBDT]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}
