/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "Space Grotesk", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "Space Mono", "ui-monospace", "monospace"],
      },
      colors: {
        severity: {
          normal:           "#22c55e",
          warning:          "#eab308",
          predicted_breach: "#f97316",
          active_breach:    "#ef4444",
        },
      },
    },
  },
  plugins: [],
};
