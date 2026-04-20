import type { ToastItem } from "./Toast";

type Listener = (items: ToastItem[]) => void;
type ShowOptions = {
  tone?: ToastItem["tone"];
  title: string;
  description?: string;
  duration?: number;
};

let idCounter = 0;
const items: ToastItem[] = [];
const listeners: Set<Listener> = new Set();

function notify() {
  const snapshot = [...items];
  listeners.forEach((l) => l(snapshot));
}

export const toastStore = {
  subscribe(listener: Listener) {
    listeners.add(listener);
    // Emit current snapshot so late subscribers see existing toasts.
    listener([...items]);
    return () => {
      listeners.delete(listener);
    };
  },
  getItems(): ToastItem[] {
    return [...items];
  },
  show({ tone = "default", title, description, duration = 3000 }: ShowOptions) {
    const id = String(++idCounter);
    items.push({ id, tone, title, description });
    notify();
    setTimeout(() => {
      const idx = items.findIndex((i) => i.id === id);
      if (idx !== -1) {
        items.splice(idx, 1);
        notify();
      }
    }, duration);
  },
  dismiss(id: string) {
    const idx = items.findIndex((i) => i.id === id);
    if (idx !== -1) {
      items.splice(idx, 1);
      notify();
    }
  },
};
