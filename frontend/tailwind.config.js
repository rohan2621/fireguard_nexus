/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "var(--fg-bg)",
        surface: "var(--fg-surface)",
        elevated: "var(--fg-elevated)",
        fgborder: "var(--fg-border)",
        fgtext: "var(--fg-text)",
        fgmuted: "var(--fg-muted)",
        accent: {
          DEFAULT: "#FF5A1F",
          hover: "#FF703B",
        },
        risk: {
          low: "#22C55E",
          moderate: "#EAB308",
          high: "#F97316",
          veryhigh: "#EF4444",
          extreme: "#DC2626",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      borderRadius: {
        none: "0px",
        sm: "2px",
        DEFAULT: "3px",
        md: "3px",
        lg: "4px",
        xl: "4px",
        "2xl": "4px",
        card: "4px",
        ctrl: "3px",
      },
      boxShadow: {
        accentGlow: "0 0 24px rgba(255,90,31,0.25)",
      },
    },
  },
  plugins: [],
};
