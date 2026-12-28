import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "./colors";
import { type } from "./type";

/** Changes resolve to false when they failed, so their dialog stays open. */
export type Change = Promise<boolean>;

/** Space the keyboard covers. Edge-to-edge Android windows no longer shrink for it. */
function useKeyboardHeight() {
  const { bottom } = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // Android's figure leaves out the navigation bar beneath the keyboard.
  return height > 0 && Platform.OS === "android" ? height + bottom : height;
}

/** A centred panel over the screen. Tapping outside, or Back, closes it. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const c = useColors();
  const keyboard = useKeyboardHeight();
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={[styles.scrim, { paddingBottom: 24 + keyboard }]}>
        <Pressable
          accessibilityLabel="Close"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View
          accessibilityViewIsModal
          style={[styles.panel, { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift }]}
        >
          {Boolean(title) && (
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: c.ink }]}
              numberOfLines={2}
            >
              {title}
            </Text>
          )}
          {children}
        </View>
      </View>
    </Modal>
  );
}

export interface MenuAction {
  label: string;
  danger?: boolean;
  onPress: () => void;
}

/** A short list of actions. Choosing one closes the menu first. */
export function MenuDialog({
  title,
  actions,
  onClose,
}: {
  title?: string;
  actions: readonly MenuAction[];
  onClose: () => void;
}) {
  const c = useColors();
  return (
    <Dialog title={title} onClose={onClose}>
      {actions.map(({ label, danger, onPress }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          onPress={() => {
            onClose();
            onPress();
          }}
          style={({ pressed }) => [
            styles.item,
            pressed && { backgroundColor: c.inset },
          ]}
        >
          <Text style={[styles.itemText, { color: danger ? c.error : c.ink }]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </Dialog>
  );
}

/** Cancel and confirm. Stays open, and usable, when the change fails. */
export function DialogActions({
  label,
  disabled = false,
  onConfirm,
  onClose,
}: {
  label: string;
  disabled?: boolean;
  onConfirm: () => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const { busy, run } = useSubmit(onConfirm, onClose);
  const blocked = disabled || busy;
  return (
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={onClose} style={styles.button}>
        <Text style={[styles.buttonText, { color: c.muted }]}>Cancel</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={run}
        style={[styles.button, { backgroundColor: blocked ? c.inset : c.primary }]}
      >
        <Text style={[styles.buttonText, { color: blocked ? c.muted : c.onPrimary }]}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

/** Runs a change once at a time and calls `onDone` only when it worked. */
export function useSubmit(change: () => Change, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void change()
      .then((ok) => {
        if (ok) onDone();
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };
  return { busy, run };
}

/** Asks for one name. */
export function NameDialog({
  title,
  label,
  placeholder,
  initial = "",
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  placeholder: string;
  initial?: string;
  onSubmit: (name: string) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  const submit = () => (trimmed ? onSubmit(trimmed) : Promise.resolve(false));
  const { run } = useSubmit(submit, onClose);
  return (
    <Dialog title={title} onClose={onClose}>
      <TextInput
        autoFocus
        accessibilityLabel={title}
        value={name}
        onChangeText={setName}
        placeholder={placeholder}
        placeholderTextColor={c.muted}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={run}
        style={[styles.input, { backgroundColor: c.inset, color: c.ink }]}
      />
      <DialogActions
        label={label}
        disabled={!trimmed}
        onConfirm={submit}
        onClose={onClose}
      />
    </Dialog>
  );
}

/** A scrolling body for lists that can outgrow the screen. */
export function DialogScroll({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export const dialogStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 46,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  rowText: { flex: 1, fontSize: 15.5, fontFamily: "DMSans_500Medium" },
  note: { fontSize: 13, lineHeight: 19, fontFamily: "DMSans_400Regular" },
});

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(10, 16, 24, 0.45)",
  },
  panel: { borderRadius: 26, borderWidth: 1, padding: 14, flexShrink: 1 },
  title: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 12,
    ...type.heading,
  },
  item: { minHeight: 50, justifyContent: "center", paddingHorizontal: 12, borderRadius: 14 },
  itemText: { fontSize: 16, fontFamily: "DMSans_500Medium" },
  scroll: { maxHeight: 340, flexGrow: 0, flexShrink: 1 },
  input: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
  },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 14 },
  button: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 18,
    borderRadius: 12,
  },
  buttonText: { fontSize: 14.5, fontFamily: "DMSans_600SemiBold" },
});
