import type { Language, PendingAction } from "./types";

export type BrandTone = "friendly" | "formal";

export interface BrandSettings {
  brand: string;
  tone: BrandTone;
  allowedActions: PendingAction[];
  languages: Language[];
}

const ALL_ACTIONS: PendingAction[] = [
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
];
const ALL_LANGUAGES: Language[] = ["en", "hinglish", "hi", "ta"];

const BRAND_CONFIGS: Record<string, Omit<BrandSettings, "brand">> = {
  Wakefit: {
    tone: "formal",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
  },
  Bewakoof: {
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
  },
  Plum: {
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
  },
  boAt: {
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
  },
  "Lenskart Lite": {
    tone: "formal",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
  },
};

export function getBrandSettings(brand: string): BrandSettings {
  const cfg = BRAND_CONFIGS[brand] ?? {
    tone: "friendly" as BrandTone,
    allowedActions: ALL_ACTIONS,
    languages: ALL_LANGUAGES,
  };
  return { brand, ...cfg };
}

export function resolveBrandLanguage(
  desired: Language,
  settings: BrandSettings
): Language {
  if (settings.languages.includes(desired)) {
    return desired;
  }
  return settings.languages[0] ?? "en";
}

export function isActionAllowed(
  action: PendingAction,
  settings: BrandSettings
): boolean {
  return settings.allowedActions.includes(action);
}
