"use client";
// Language for the public pages: Vietnamese or English. Starts from the browser language, remembers the
// visitor's choice (localStorage). The owner console stays English.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { MESSAGES, type Lang, type MessageKey } from "./messages";

const STORE = "payladder.lang";

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: MessageKey) => string;
}

const Ctx = createContext<I18n>({ lang: "en", setLang: () => {}, t: (k) => MESSAGES[k].en });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => {
    const saved = localStorage.getItem(STORE);
    const l: Lang = saved === "vi" || saved === "en" ? saved : navigator.language.toLowerCase().startsWith("vi") ? "vi" : "en";
    setLangState(l);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(STORE, l);
    setLangState(l);
  }, []);
  const t = useCallback((k: MessageKey) => MESSAGES[k][lang], [lang]);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
