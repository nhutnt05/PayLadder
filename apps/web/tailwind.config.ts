import type { Config } from "tailwindcss";

// PayLadder design system. Light UI on a cool-gray canvas, a deep navy for the app sidebar and the
// landing hero, one blue-violet brand ramp for actions. Dark variants in older markup stay inert
// (darkMode "class" and the class is never set), so every screen renders the same, tested theme.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eef2ff",
          100: "#e0e7ff",
          200: "#c7d2fe",
          300: "#a5b4fc",
          400: "#818cf8",
          500: "#5b6cf0",
          600: "#4453e0",
          700: "#3640c2",
          800: "#2e369b",
          900: "#2a327a",
        },
        navy: {
          700: "#1b2440",
          800: "#121a31",
          900: "#0b1224",
          950: "#070c1a",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.06)",
        lift: "0 8px 24px -6px rgb(16 24 40 / 0.12), 0 2px 6px rgb(16 24 40 / 0.06)",
      },
      keyframes: {
        "fade-up": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "translateY(0)" } },
      },
      animation: { "fade-up": "fade-up 220ms ease-out both" },
    },
  },
  plugins: [],
};
export default config;
