import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import bn from "../locales/bn.json";
import { lookupTranslation, toBanglaDigits } from "./i18n";

function flattenKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === "object" ? flattenKeys(v as Record<string, unknown>, path) : [path];
  });
}

describe("Bilingual i18n support (EN + BN)", () => {
  it("keeps 100% key parity between en.json and bn.json", () => {
    const enKeys = flattenKeys(en).sort();
    const bnKeys = flattenKeys(bn).sort();
    expect(enKeys).toEqual(bnKeys);
    expect(enKeys.length).toBeGreaterThan(50);
  });

  it("interpolates variables cleanly in both languages", () => {
    expect(lookupTranslation("en", "toast.savedAsEval", { id: 7 })).toContain("#7");
    expect(lookupTranslation("bn", "toast.savedAsEval", { id: 7 })).toContain("#7");
  });

  it("converts Latin digits to Bangla digits accurately", () => {
    expect(toBanglaDigits("৳1,360")).toBe("৳১,৩৬০");
  });
});
