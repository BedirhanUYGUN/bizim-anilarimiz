export const colors = {
  background: "#fff8f3",
  surface: "#fffdfb",
  primary: "#d96666",
  secondary: "#29445b",
  accent: "#f5c26b",
  text: "#2a1f1d",
  muted: "#7c6762",
  border: "#f0d9d2",
  errorLight: "#fef2f2",
  errorBorder: "#fecaca",
  heartPink: "#ff6b8a",
};

export const textColors = {
  primary: "#2a1f1d",
  secondary: "#4a3a36",
  muted: "#7c6762",
  subtle: "#b39a94",
  inverse: "#fffdfb",
};

export const stateColors = {
  pressed: "rgba(217, 102, 102, 0.12)",
  disabled: "rgba(42, 31, 29, 0.28)",
  focus: "rgba(217, 102, 102, 0.35)",
  hover: "rgba(217, 102, 102, 0.06)",
};

export const spineColors = {
  line: "rgba(217, 102, 102, 0.25)",
  lineActive: "rgba(217, 102, 102, 0.55)",
  node: "#d96666",
  nodeRing: "rgba(217, 102, 102, 0.18)",
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

export const radius = {
  sm: 12,
  md: 20,
  lg: 28,
  pill: 999,
} as const;

export const fontSize = {
  xs: 12,
  sm: 14,
  base: 16,
  md: 20,
  lg: 28,
  xl: 36,
} as const;

export const fontFamily = {
  displayRegular: "Fraunces_400Regular",
  displayItalic: "Fraunces_400Regular_Italic",
  displaySemiBold: "Fraunces_600SemiBold",
  uiRegular: "Inter_400Regular",
  uiMedium: "Inter_500Medium",
  uiSemiBold: "Inter_600SemiBold",
} as const;

export const lineHeight = {
  display: (size: number) => Math.round(size * 1.2),
  body: (size: number) => Math.round(size * 1.4),
} as const;

export const overlay = {
  text: "rgba(255,255,255,0.85)",
};

export const gradients = {
  photoOverlay: ["transparent", "rgba(0,0,0,0.55)"] as const,
  warmA: [colors.primary, colors.accent] as const,
  warmB: [colors.secondary, colors.accent] as const,
};

export const glass = {
  background: "rgba(255, 253, 251, 0.72)",
  heroBackground: "rgba(255, 253, 251, 0.82)",
  border: "rgba(240, 217, 210, 0.5)",
  shadow: "rgba(217, 102, 102, 0.08)",
  gradientOverlay: ["rgba(255,255,255,0.15)", "transparent"] as const,
};

export const animation = {
  spring: {
    gentle: { damping: 15, stiffness: 120 },
    bouncy: { damping: 10, stiffness: 150 },
    quick: { damping: 20, stiffness: 200 },
  },
  timing: {
    fast: 200,
    normal: 350,
    slow: 600,
  },
  stagger: {
    card: 80,
    item: 60,
    section: 120,
  },
};

export const shadows = {
  card: {
    shadowColor: colors.primary,
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    elevation: 3,
  },
  elevated: {
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 8,
  },
  soft: {
    shadowColor: "#2a1f1d",
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 12,
    elevation: 2,
  },
};
