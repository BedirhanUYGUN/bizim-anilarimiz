import { type ReactNode } from "react";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";

type Props = {
  children: ReactNode;
};

export function SheetProvider({ children }: Props) {
  return <BottomSheetModalProvider>{children}</BottomSheetModalProvider>;
}
