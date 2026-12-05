"use client";
// Copy for the public pages. The product is English only; t() looks a key up in lib/messages.ts so the
// wording lives in one place.
import { createContext, useContext, type ReactNode } from "react";
import { MESSAGES, type MessageKey } from "./messages";

const t = (k: MessageKey): string => MESSAGES[k];
const Ctx = createContext({ t });

export function I18nProvider({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={{ t }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
