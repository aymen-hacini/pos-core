import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { isolateNumbers } from "../core/bidi";
import { ar } from "./ar";
import { fr } from "./fr";

export type Lang = "ar" | "fr";

/** Numbers, dates and phones inside Arabic sentences keep their left-to-right order. */
const ltrNumbers = { type: "postProcessor" as const, name: "ltrNumbers", process: (value: string) => (typeof value === "string" ? isolateNumbers(value) : value) };

void i18n.use(initReactI18next).use(ltrNumbers).init({
  resources: { ar: { translation: ar }, fr: { translation: fr } },
  lng: "ar",
  fallbackLng: "fr",
  interpolation: { escapeValue: false },
  returnNull: false,
  postProcess: "ltrNumbers",
});

/** Switches language and flips the whole layout for Arabic. */
export function applyLanguage(lang: Lang): void {
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
}

export { i18n, ar, fr };
