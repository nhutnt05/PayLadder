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
        sans: ["var(--font-sans)", "Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.06)",
        lift: "0 8px 24px -6px rgb(16 24 40 / 0.12), 0 2px 6px rgb(16 24 40 / 0.06)",
        glow: "0 0 0 1px rgb(129 140 248 / 0.25), 0 10px 40px -10px rgb(91 108 240 / 0.55)",
      },
      keyframes: {
        "fade-up": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        // Landing page motion (all disabled by prefers-reduced-motion in globals.css).
        marquee: { from: { transform: "translateX(0)" }, to: { transform: "translateX(-50%)" } },
        rise: { from: { opacity: "0", transform: "translateY(16px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        beam: { "0%": { transform: "translateY(-100%)" }, "100%": { transform: "translateY(400%)" } },
        "block-in": { from: { opacity: "0", transform: "translateX(-12px) scale(.96)" }, to: { opacity: "1", transform: "translateX(0) scale(1)" } },
      },
      animation: {
        "fade-up": "fade-up 220ms ease-out both",
        marquee: "marquee 40s linear infinite",
        rise: "rise 700ms cubic-bezier(.2,.8,.2,1) both",
        beam: "beam 2.6s ease-in-out infinite",
        "block-in": "block-in 450ms cubic-bezier(.2,.8,.2,1) both",
      },
    },
  },
  plugins: [],
};
export default config;
