import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

import { Dialog } from "./Dialog";

type ConfirmOptions = {
  title: string;
  description?: string;
  danger?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
};

type DialogContextValue = {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
};

const DialogContext = createContext<DialogContextValue | null>(null);

export function useDialog() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialog must be used inside DialogProvider.");
  return ctx;
}

type DialogState = ConfirmOptions & {
  isOpen: boolean;
  resolve: (value: boolean) => void;
};

const noop = () => {};

const INITIAL: DialogState = {
  isOpen: false,
  title: "",
  resolve: noop,
};

export function DialogProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DialogState>(INITIAL);
  const resolveRef = useRef<(value: boolean) => void>(noop);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      setState({ ...opts, isOpen: true, resolve });
    });
  }, []);

  function handleConfirm() {
    resolveRef.current(true);
    setState((prev) => ({ ...prev, isOpen: false }));
  }

  function handleCancel() {
    resolveRef.current(false);
    setState((prev) => ({ ...prev, isOpen: false }));
  }

  return (
    <DialogContext.Provider value={{ confirm }}>
      {children}
      <Dialog
        isOpen={state.isOpen}
        onClose={handleCancel}
        title={state.title}
        description={state.description}
        tone={state.danger ? "danger" : "default"}
        primaryAction={{
          label: state.confirmLabel ?? "Tamam",
          onPress: handleConfirm,
        }}
        secondaryAction={{
          label: state.cancelLabel ?? "İptal",
          onPress: handleCancel,
        }}
      />
    </DialogContext.Provider>
  );
}
