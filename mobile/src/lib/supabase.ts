// KRİTİK: Bu polyfill en üstte kalmalı — global.crypto.getRandomValues'u
// Hermes runtime'a enjekte eder. secureStorage.ts'deki AES anahtar üretimi
// buna bağlıdır; sıralaması değiştirilmemelidir.
import "react-native-get-random-values";
import "react-native-url-polyfill/auto";

import { createClient } from "@supabase/supabase-js";

import { secureStorage } from "./secureStorage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
  "";

export const supabaseEnabled = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(
  supabaseUrl || "https://placeholder.supabase.co",
  supabaseAnonKey || "placeholder-key",
  {
    auth: {
      storage: secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);
