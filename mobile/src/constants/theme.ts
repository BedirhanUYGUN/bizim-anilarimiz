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
};

export const overlay = {
  text: "rgba(255,255,255,0.85)",
};

export const gradients = {
  photoOverlay: ["transparent", "rgba(0,0,0,0.55)"] as const,
  warmA: [colors.primary, colors.accent] as const,
  warmB: [colors.secondary, colors.accent] as const,
};

