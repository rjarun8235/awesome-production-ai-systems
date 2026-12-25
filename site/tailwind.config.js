const color = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const colors = ["bg", "panel", "ink", "mute", "line", "accent", "soft", "warn", "warn-soft", "gold"];

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: Object.fromEntries(colors.map((c) => [c, color(c)])),
      fontFamily: {
        display: ['"Schibsted Grotesk Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ['"IBM Plex Sans Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      borderRadius: { DEFAULT: "6px", md: "8px", lg: "12px", xl: "16px" },
    },
  },
};
