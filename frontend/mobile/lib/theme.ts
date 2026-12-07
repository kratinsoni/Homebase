import { useColorScheme } from "react-native";

// Raw color values for places that cannot use className
// (icons, placeholders, spinners, gradients, animated styles).
// Keep in sync with tailwind.config.js.
const light = {
  canvas: "#F6F6FA",
  surface: "#FFFFFF",
  elevated: "#EFEFF5",
  line: "#E6E6EF",
  ink: "#0E0E16",
  muted: "#6E6E85",
  faint: "#A5A5B8",
  brand: "#6D5EF2",
  brandSoft: "#EEF0FF",
  success: "#16A34A",
  warning: "#D97706",
  danger: "#DC2626",
  shadow: "#2A2550",
};

const dark: typeof light = {
  canvas: "#09090F",
  surface: "#14141C",
  elevated: "#1D1D28",
  line: "#272734",
  ink: "#F3F3F8",
  muted: "#8E8EA6",
  faint: "#5C5C72",
  brand: "#8580F9",
  brandSoft: "#211F3D",
  success: "#22C55E",
  warning: "#F59E0B",
  danger: "#F87171",
  shadow: "#000000",
};

export type Theme = typeof light & { dark: boolean };

// The main brand gradient (buttons, user bubbles, logo)
export const gradients = {
  brand: ["#7C6CFA", "#5B45E4"] as const,
  brandVivid: ["#8B7BFF", "#6D5EF2", "#A855F7"] as const,
};

// Colors for conversation avatars, picked from the conversation id
export const accentPairs: readonly (readonly [string, string])[] = [
  ["#7C6CFA", "#5B45E4"],
  ["#F472B6", "#DB2777"],
  ["#38BDF8", "#0284C7"],
  ["#34D399", "#059669"],
  ["#FBBF24", "#D97706"],
  ["#A78BFA", "#7C3AED"],
  ["#FB7185", "#E11D48"],
];

export function accentFor(key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return accentPairs[Math.abs(hash) % accentPairs.length];
}

export function useTheme(): Theme {
  const scheme = useColorScheme();
  const isDark = scheme === "dark";
  return { ...(isDark ? dark : light), dark: isDark };
}
