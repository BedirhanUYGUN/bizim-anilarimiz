// Tema sistemi: light + dark paletteler. Tüm runtime renkleri ThemeContext üzerinden
// gelir; bu dosya statik token'ları (spacing/radius/font/motion/elevation/...) ve iki
// paleti dışa aktarır. Geriye uyumluluk için top-level `colors`, `textColors`, `glass`,
// `spineColors`, `stateColors`, `buttonTokens` light paletin aliası olarak kalır —
// `useTheme()` kullanmayan eski dosyalar bozulmadan light modda çalışmaya devam eder.

type CoreColors = {
  background: string;
  surface: string;
  primary: string;
  secondary: string;
  accent: string;
  text: string;
  muted: string;
  border: string;
  errorLight: string;
  errorBorder: string;
  heartPink: string;
};

type TextColors = {
  primary: string;
  secondary: string;
  muted: string;
  subtle: string;
  inverse: string;
};

type StateColors = {
  pressed: string;
  disabled: string;
  focus: string;
  hover: string;
};

type SpineColors = {
  line: string;
  lineActive: string;
  node: string;
  nodeRing: string;
};

type GlassColors = {
  background: string;
  heroBackground: string;
  border: string;
  shadow: string;
  gradientOverlay: readonly [string, string];
};

type ButtonVariantTokens = {
  bg: string;
  bgPressed: string;
  fg: string;
  border: string;
  borderPressed: string;
  gradientStart?: string;
  gradientEnd?: string;
};

type ButtonTokens = {
  primary: ButtonVariantTokens;
  secondary: ButtonVariantTokens;
  ghost: ButtonVariantTokens;
  danger: ButtonVariantTokens;
  warm: ButtonVariantTokens;
};

export type Palette = {
  colors: CoreColors;
  textColors: TextColors;
  stateColors: StateColors;
  spineColors: SpineColors;
  glass: GlassColors;
  buttonTokens: ButtonTokens;
};

// ---------------------------------------------------------------------------
// Light palet (mevcut renkler korunur)
// ---------------------------------------------------------------------------

const lightColors: CoreColors = {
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

const lightTextColors: TextColors = {
  primary: "#2a1f1d",
  secondary: "#4a3a36",
  muted: "#7c6762",
  subtle: "#b39a94",
  inverse: "#fffdfb",
};

const lightStateColors: StateColors = {
  pressed: "rgba(217, 102, 102, 0.12)",
  disabled: "rgba(42, 31, 29, 0.28)",
  focus: "rgba(217, 102, 102, 0.35)",
  hover: "rgba(217, 102, 102, 0.06)",
};

const lightSpineColors: SpineColors = {
  line: "rgba(217, 102, 102, 0.25)",
  lineActive: "rgba(217, 102, 102, 0.55)",
  node: "#d96666",
  nodeRing: "rgba(217, 102, 102, 0.18)",
};

const lightGlass: GlassColors = {
  background: "rgba(255, 253, 251, 0.72)",
  heroBackground: "rgba(255, 253, 251, 0.82)",
  border: "rgba(240, 217, 210, 0.5)",
  shadow: "rgba(217, 102, 102, 0.08)",
  gradientOverlay: ["rgba(255,255,255,0.15)", "transparent"] as const,
};

const lightButtonTokens: ButtonTokens = {
  primary: {
    bg: lightColors.primary,
    bgPressed: "#c45555",
    fg: "#ffffff",
    border: "transparent",
    borderPressed: "transparent",
  },
  secondary: {
    bg: lightColors.surface,
    bgPressed: lightColors.background,
    fg: lightColors.secondary,
    border: lightColors.secondary,
    borderPressed: lightColors.secondary,
  },
  ghost: {
    bg: "transparent",
    bgPressed: "rgba(217, 102, 102, 0.08)",
    fg: lightColors.primary,
    border: "transparent",
    borderPressed: "transparent",
  },
  danger: {
    bg: lightColors.errorLight,
    bgPressed: "#fee2e2",
    fg: "#b42318",
    border: lightColors.errorBorder,
    borderPressed: "#fca5a5",
  },
  warm: {
    bg: lightColors.primary,
    bgPressed: lightColors.accent,
    fg: "#ffffff",
    border: "transparent",
    borderPressed: "transparent",
    gradientStart: lightColors.primary,
    gradientEnd: lightColors.accent,
  },
};

export const lightPalette: Palette = {
  colors: lightColors,
  textColors: lightTextColors,
  stateColors: lightStateColors,
  spineColors: lightSpineColors,
  glass: lightGlass,
  buttonTokens: lightButtonTokens,
};

// ---------------------------------------------------------------------------
// Dark palet (sıcak ton korunarak koyu zemin)
// ---------------------------------------------------------------------------

const darkColors: CoreColors = {
  background: "#1a1410",
  surface: "#241b18",
  primary: "#e88080",
  secondary: "#7ba3c4",
  accent: "#f5c26b",
  text: "#f4ebe7",
  muted: "#a89489",
  border: "#3a2c27",
  errorLight: "#3a1a1a",
  errorBorder: "#5a2828",
  heartPink: "#ff8aa3",
};

const darkTextColors: TextColors = {
  primary: "#f4ebe7",
  secondary: "#d4c4be",
  muted: "#a89489",
  subtle: "#7a6660",
  inverse: "#1a1410",
};

const darkStateColors: StateColors = {
  pressed: "rgba(232, 128, 128, 0.18)",
  disabled: "rgba(244, 235, 231, 0.24)",
  focus: "rgba(232, 128, 128, 0.4)",
  hover: "rgba(232, 128, 128, 0.08)",
};

const darkSpineColors: SpineColors = {
  line: "rgba(232, 128, 128, 0.28)",
  lineActive: "rgba(232, 128, 128, 0.6)",
  node: "#e88080",
  nodeRing: "rgba(232, 128, 128, 0.22)",
};

const darkGlass: GlassColors = {
  background: "rgba(36, 27, 24, 0.72)",
  heroBackground: "rgba(36, 27, 24, 0.85)",
  border: "rgba(58, 44, 39, 0.7)",
  shadow: "rgba(0, 0, 0, 0.35)",
  gradientOverlay: ["rgba(255,255,255,0.06)", "transparent"] as const,
};

const darkButtonTokens: ButtonTokens = {
  primary: {
    bg: darkColors.primary,
    bgPressed: "#c66a6a",
    fg: "#1a1410",
    border: "transparent",
    borderPressed: "transparent",
  },
  secondary: {
    bg: darkColors.surface,
    bgPressed: darkColors.background,
    fg: darkColors.secondary,
    border: darkColors.secondary,
    borderPressed: darkColors.secondary,
  },
  ghost: {
    bg: "transparent",
    bgPressed: "rgba(232, 128, 128, 0.12)",
    fg: darkColors.primary,
    border: "transparent",
    borderPressed: "transparent",
  },
  danger: {
    bg: darkColors.errorLight,
    bgPressed: "#4a2020",
    fg: "#ff8a8a",
    border: darkColors.errorBorder,
    borderPressed: "#7a3838",
  },
  warm: {
    bg: darkColors.primary,
    bgPressed: darkColors.accent,
    fg: "#1a1410",
    border: "transparent",
    borderPressed: "transparent",
    gradientStart: darkColors.primary,
    gradientEnd: darkColors.accent,
  },
};

export const darkPalette: Palette = {
  colors: darkColors,
  textColors: darkTextColors,
  stateColors: darkStateColors,
  spineColors: darkSpineColors,
  glass: darkGlass,
  buttonTokens: darkButtonTokens,
};

// ---------------------------------------------------------------------------
// Geriye uyumluluk (eski statik importlar light palet alır)
// ---------------------------------------------------------------------------

export const colors = lightPalette.colors;
export const textColors = lightPalette.textColors;
export const stateColors = lightPalette.stateColors;
export const spineColors = lightPalette.spineColors;
export const glass = lightPalette.glass;
export const buttonTokens = lightPalette.buttonTokens;

// ---------------------------------------------------------------------------
// Statik token'lar (tema-bağımsız)
// ---------------------------------------------------------------------------

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
  /** KeyboardAwareScrollView bottomOffset — klavye açıkken içeriğin görünür kalması için */
  bottomOffset: 20,
} as const;

export const radius = {
  xs: 8,
  sm: 12,
  md: 20,
  lg: 28,
  xl: 28,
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
  warmA: [lightColors.primary, lightColors.accent] as const,
  warmB: [lightColors.secondary, lightColors.accent] as const,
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
    shadowColor: lightColors.primary,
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

export const elevation = {
  level0: {},
  level1: {
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 2,
  },
  level2: {
    shadowColor: "#000",
    shadowOpacity: 0.09,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    elevation: 4,
  },
  level3: {
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 8,
  },
  level4: {
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
    elevation: 16,
  },
} as const;

export const motion = {
  duration: {
    instant: 120,
    fast: 200,
    normal: 300,
    slow: 500,
  },
  easing: {
    standard: "ease-in-out" as const,
    decelerate: "ease-out" as const,
    accelerate: "ease-in" as const,
    emphasized: "cubic-bezier(0.2, 0, 0, 1)" as const,
  },
} as const;

export const haptics = {
  selection: "selection",
  impactLight: "impactLight",
  impactMedium: "impactMedium",
  success: "success",
  warning: "warning",
  error: "error",
} as const;

export const zIndex = {
  base: 0,
  card: 10,
  fab: 40,
  sheet: 80,
  toast: 90,
  dialog: 100,
  viewer: 110,
} as const;

export const hitSlop = {
  sm: 8,
  md: 12,
} as const;

export const opacity = {
  disabled: 0.55,
  pressed: 0.85,
  overlay: 0.35,
} as const;
