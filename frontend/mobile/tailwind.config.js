/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./components/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  darkMode: "media",
  theme: {
    extend: {
      // Keep these in sync with lib/theme.ts (used where a raw color value is needed)
      colors: {
        brand: {
          50: "#EEF0FF",
          100: "#E0E3FF",
          200: "#C6CAFF",
          300: "#A3A6FD",
          400: "#8580F9",
          500: "#6D5EF2",
          600: "#5B45E4",
          700: "#4C37C8",
          800: "#3F2FA2",
          900: "#352C80",
        },
        canvas: { DEFAULT: "#F6F6FA", dark: "#09090F" },
        surface: { DEFAULT: "#FFFFFF", dark: "#14141C" },
        elevated: { DEFAULT: "#EFEFF5", dark: "#1D1D28" },
        line: { DEFAULT: "#E6E6EF", dark: "#272734" },
        ink: { DEFAULT: "#0E0E16", dark: "#F3F3F8" },
        muted: { DEFAULT: "#6E6E85", dark: "#8E8EA6" },
      },
    },
  },
  plugins: [],
};
