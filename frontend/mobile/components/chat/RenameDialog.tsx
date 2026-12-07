import { useState } from "react";
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import { useTheme } from "@/lib/theme";
import { MAX_TITLE_LENGTH } from "@/lib/useConversations";

type Props = {
  /** The dialog is open while this is set */
  visible: boolean;
  initialTitle: string;
  onCancel: () => void;
  onSave: (title: string) => void;
};

/** A small centered dialog with one text field, for giving a chat a new name. */
export function RenameDialog({ visible, initialTitle, onCancel, onSave }: Props) {
  const t = useTheme();
  const [value, setValue] = useState(initialTitle);

  // Start from the current title each time the dialog opens
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setValue(initialTitle);
  }

  const title = value.trim();
  const canSave = title.length > 0 && title !== initialTitle.trim();

  function save() {
    if (canSave) onSave(title);
    else onCancel(); // empty or unchanged: nothing to save
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <Pressable style={[styles.fill, styles.backdrop]} onPress={onCancel} accessibilityLabel="Close">
          {/* Pressable here stops taps on the card from closing the dialog */}
          <Pressable style={[styles.card, { backgroundColor: t.surface, borderColor: t.line }]} onPress={() => {}}>
            <Text className="mb-4 text-[18px] font-bold text-ink dark:text-ink-dark">Rename chat</Text>
            <TextField
              value={value}
              onChangeText={setValue}
              placeholder="Chat name"
              autoFocus
              selectTextOnFocus
              maxLength={MAX_TITLE_LENGTH}
              returnKeyType="done"
              onSubmitEditing={save}
            />
            <View style={styles.actions}>
              <Button title="Cancel" variant="secondary" size="md" onPress={onCancel} style={styles.action} />
              <Button title="Save" size="md" onPress={save} disabled={!canSave} style={styles.action} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 24 },
  card: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    padding: 20,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actions: { flexDirection: "row", gap: 10, marginTop: 18 },
  action: { flex: 1 },
});
