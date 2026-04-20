import { useCallback } from "react";
import { toastStore } from "./toastStore";

type ShowOptions = {
  tone?: "default" | "success" | "error" | "info";
  title: string;
  description?: string;
  duration?: number;
};

export function useToast() {
  const show = useCallback((opts: ShowOptions) => {
    toastStore.show(opts);
  }, []);

  return { show };
}
