import type { Config } from "tailwindcss";

// Light and dark follow the OS setting (prefers-color-scheme).
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  darkMode: "media",
  theme: { extend: {} },
  plugins: [],
};
export default config;
