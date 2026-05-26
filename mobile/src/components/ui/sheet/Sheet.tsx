import { forwardRef, useCallback, useEffect, useRef, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BottomSheetModal as BottomSheetModalComponent,
  BottomSheetBackdrop,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import type { BottomSheetModalMethods } from "@gorhom/bottom-sheet/lib/typescript/types";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius, spacing, zIndex } from "../../../constants/theme";
import { IconButton } from "../IconButton";

type SheetProps = {
  isOpen: boolean;
  onClose: () => void;
  snapPoints?: (string | number)[];
  title?: string;
  children?: ReactNode;
};

function SheetHeader({ title, onClose }: { title?: string; onClose: () => void }) {
  return (
    <View style={headerStyles.row}>
      {title ? <Text style={headerStyles.title}>{title}</Text> : <View style={headerStyles.spacer} />}
      <IconButton icon="close" size="sm" variant="ghost" tone="neutral" onPress={onClose} />
    </View>
  );
}

function SheetBody({ children }: { children?: ReactNode }) {
  return <View style={bodyStyles.body}>{children}</View>;
}

function SheetFooter({ children }: { children?: ReactNode }) {
  return <View style={footerStyles.footer}>{children}</View>;
}

function SheetBackdrop(props: BottomSheetBackdropProps) {
  return <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} />;
}

function SheetBase({ isOpen, onClose, snapPoints = ["50%"], title, children }: SheetProps, _ref: React.Ref<unknown>) {
  const modalRef = useRef<BottomSheetModalMethods>(null);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (isOpen) {
      modalRef.current?.present();
    } else {
      modalRef.current?.dismiss();
    }
  }, [isOpen]);

  const handleDismiss = useCallback(() => {
    onClose();
  }, [onClose]);

  return (
    <BottomSheetModalComponent
      ref={modalRef}
      snapPoints={snapPoints}
      onDismiss={handleDismiss}
      backdropComponent={SheetBackdrop}
      backgroundStyle={styles.background}
      handleIndicatorStyle={styles.handle}
    >
      <BottomSheetView
        style={[
          styles.contentContainer,
          { paddingBottom: spacing.lg + insets.bottom },
        ]}
      >
        {title ? <SheetHeader title={title} onClose={onClose} /> : null}
        {children}
      </BottomSheetView>
    </BottomSheetModalComponent>
  );
}

const SheetForwarded = forwardRef(SheetBase);

export const Sheet = Object.assign(SheetForwarded, {
  Header: SheetHeader,
  Body: SheetBody,
  Footer: SheetFooter,
});

const styles = StyleSheet.create({
  background: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
  },
  handle: {
    backgroundColor: colors.border,
    width: 40,
  },
  contentContainer: {
    paddingBottom: spacing.lg,
    zIndex: zIndex.sheet,
  },
});

const headerStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.text,
  },
  spacer: {
    flex: 1,
  },
});

const bodyStyles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing.base,
    gap: spacing.sm,
  },
});

const footerStyles = StyleSheet.create({
  footer: {
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
