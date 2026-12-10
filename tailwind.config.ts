import type { Config } from "tailwindcss";
import defaultTheme from "tailwindcss/defaultTheme";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Surfaces and dark-brown ink used across the app.
        paper: "#ffffff", // card and page surfaces
        cream: "#fdfaf6", // warm page background behind white cards
        cta: { DEFAULT: "#40653a", hover: "#365b31" }, // primary buttons (olive); white text
        ink: "#3b291c", // main text
        // Earthy olive from the Fablebound logo (600 is the logo ink).
        brand: {
          50: "#f6f8f5",
          100: "#e9eee8",
          200: "#d2ddd0",
          300: "#afc2ac",
          400: "#84a27f",
          500: "#5d8e58",
          600: "#40653a",
          700: "#365b31",
        },
      },
      fontFamily: {
        serif: ["var(--font-lora)", ...defaultTheme.fontFamily.serif],
      },
    },
  },
  plugins: [],
};

export default config;
