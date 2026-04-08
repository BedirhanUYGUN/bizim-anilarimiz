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
};

