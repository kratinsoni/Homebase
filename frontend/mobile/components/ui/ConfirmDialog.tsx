import { Modal, Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/lib/theme";

import { Button } from "./Button";

type Props = {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel: string;
  /** Shows the confirm button in red */
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/**
 * A yes/no question in a small centered dialog.
 * Used in place of Alert.alert, which shows no buttons on web.
 */
export function ConfirmDialog({ visible, title, message, confirmLabel, destructive, onCancel, onConfirm }: Props) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onCancel} accessibilityLabel="Cancel">
        {/* Pressable here stops taps on the card from closing the dialog */}
        <Pressable
          style={[styles.card, { backgroundColor: t.surface, borderColor: t.line }]}
          onPress={() => {}}
          accessibilityRole="alert"
        >
          <Text className="text-[18px] font-bold text-ink dark:text-ink-dark">{title}</Text>
          {message && (
            <Text className="mt-2 text-[15px] leading-[21px] text-muted dark:text-muted-dark">{message}</Text>
          )}
          <View style={styles.actions}>
            <Button title="Cancel" variant="secondary" size="md" onPress={onCancel} style={styles.action} />
            <Button
              title={confirmLabel}
              variant={destructive ? "danger" : "primary"}
              size="md"
              onPress={onConfirm}
              style={styles.action}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 24 },
  card: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    padding: 20,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actions: { flexDirection: "row", gap: 10, marginTop: 20 },
  action: { flex: 1 },
});
