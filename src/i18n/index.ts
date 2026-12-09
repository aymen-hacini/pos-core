import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { ar } from "./ar";
import { fr } from "./fr";

export type Lang = "ar" | "fr";

void i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, fr: { translation: fr } },
  lng: "ar",
  fallbackLng: "fr",
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** Switches language and flips the whole layout for Arabic. */
export function applyLanguage(lang: Lang): void {
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
}

export { i18n, ar, fr };
