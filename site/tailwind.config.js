const color = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        bg: color("bg"),
        panel: color("panel"),
        ink: color("ink"),
        mute: color("mute"),
        line: color("line"),
        accent: color("accent"),
        soft: color("soft"),
        warn: color("warn"),
        "warn-soft": color("warn-soft"),
      },
      fontFamily: {
        sans: ['"IBM Plex Sans Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      borderRadius: { DEFAULT: "4px", md: "6px", lg: "8px" },
    },
  },
};
