import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { darkPalette, lightPalette, type Palette } from "../constants/theme";

export type ThemeMode = "light" | "dark" | "system";
export type EffectiveMode = "light" | "dark";

type ThemeContextValue = Palette & {
  mode: ThemeMode;
  effectiveMode: EffectiveMode;
  setMode: (mode: ThemeMode) => void;
};

const STORAGE_KEY = "@bizim-anilarimiz/theme-mode";

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((value) => {
        if (value === "light" || value === "dark" || value === "system") {
          setModeState(value);
        }
      })
      .catch(() => {
        /* depolama erişilemiyorsa system kalır */
      })
      .finally(() => setHydrated(true));
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {
      /* en iyi-çaba */
    });
  }, []);

  const effectiveMode: EffectiveMode =
    mode === "system" ? (systemScheme === "dark" ? "dark" : "light") : mode;

  const palette = effectiveMode === "dark" ? darkPalette : lightPalette;

  const value = useMemo<ThemeContextValue>(
    () => ({
      ...palette,
      mode,
      effectiveMode,
      setMode,
    }),
    [palette, mode, effectiveMode, setMode],
  );

  // AsyncStorage hidrasyonu bitmeden render ediyoruz; default "system" mantıklı bir
  // ilk değer ve hidrasyondan sonra useState set'i re-render tetikler.
  void hydrated;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return ctx;
}

// Stil oluşturmayı dependent fonksiyon olarak alıp tema değişince re-create eder.
// Kullanım:
//   const styles = useThemedStyles(makeStyles);
// Modül seviyesinde makeStyles = (t) => StyleSheet.create({ ... t.colors.X ... }).
export function useThemedStyles<T>(factory: (palette: Palette) => T): T {
  const palette = useTheme();
  // factory'nin stabil olduğunu varsayıyoruz (modül seviyesinde tanımlı).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => factory(palette), [palette]);
}
