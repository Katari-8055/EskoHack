/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#FAF8F5",
        ink: { DEFAULT: "#0F1B2D", soft: "#3A4658", muted: "#667085" },
        hair: "#E7E1D8",
        teal: { DEFAULT: "#0E9F9A", 50: "#E8F6F5", 100: "#CDEDEB", 600: "#0B8580", 700: "#096B67" },
        coral: { DEFAULT: "#FF6B5B", 50: "#FFF0EE", 600: "#E5503F" },
        amber: { DEFAULT: "#D98C00", 50: "#FFF6E3", 100: "#FDEBC2", 700: "#9A6300" },
        ok: { DEFAULT: "#1E9E5A", 50: "#E9F7EF", 700: "#147040" },
        bad: { DEFAULT: "#D64541", 50: "#FCEDEC", 700: "#A32E2A" },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"],
        display: ["'Space Grotesk'", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        soft: "0 1px 2px rgba(15,27,45,0.04), 0 8px 24px -12px rgba(15,27,45,0.12)",
        lift: "0 2px 4px rgba(15,27,45,0.05), 0 18px 40px -16px rgba(15,27,45,0.22)",
      },
      keyframes: {
        scan: { "0%": { top: "0%" }, "100%": { top: "100%" } },
        pulsebox: { "0%,100%": { opacity: "1" }, "50%": { opacity: "0.35" } },
      },
      animation: { scan: "scan 2.4s ease-in-out infinite alternate", pulsebox: "pulsebox 0.6s ease-in-out 3" },
    },
  },
  plugins: [],
};
