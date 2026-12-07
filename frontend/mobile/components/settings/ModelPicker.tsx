import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { PressableScale } from "@/components/ui/PressableScale";
import { TextField } from "@/components/ui/TextField";
import { haptic } from "@/lib/haptics";
import { useProviderModels, type ModelOption } from "@/lib/models";
import { useTheme } from "@/lib/theme";

type Props = {
  provider: string;
  providerName: string;
  value: string;
  onChange: (model: string) => void;
};

/** The "Model" field in settings: shows the chosen model and opens a list to pick from. */
export function ModelPicker({ provider, providerName, value, onChange }: Props) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const { models } = useProviderModels(provider);
  const current = models.find((m) => m.id === value);

  return (
    <View>
      <Text className="mb-2 ml-1 text-[13px] font-semibold text-muted dark:text-muted-dark">Model</Text>
      <PressableScale
        onPress={() => setOpen(true)}
        scaleTo={0.98}
        feedback="select"
        accessibilityRole="button"
        accessibilityLabel={value ? `Model: ${current?.label ?? value}. Change model` : "Choose a model"}
        style={[styles.field, { backgroundColor: t.elevated, borderColor: t.line }]}
      >
        <Ionicons name="hardware-chip-outline" size={19} color={t.muted} />
        <View style={{ flex: 1 }}>
          {value ? (
            <>
              <Text numberOfLines={1} className="text-[16px] text-ink dark:text-ink-dark">
                {current?.label ?? value}
              </Text>
              <Text numberOfLines={1} className="mt-0.5 text-[12px] text-muted dark:text-muted-dark">
                {current ? value : "Custom model ID"}
              </Text>
            </>
          ) : (
            <Text style={{ color: t.faint, fontSize: 16 }}>Choose a model</Text>
          )}
        </View>
        <Ionicons name="chevron-down" size={18} color={t.muted} />
      </PressableScale>

      <ModelSheet
        visible={open}
        provider={provider}
        providerName={providerName}
        value={value}
        onClose={() => setOpen(false)}
        onPick={(id) => {
          haptic.select();
          onChange(id);
          setOpen(false);
        }}
      />
    </View>
  );
}

type SheetProps = {
  visible: boolean;
  provider: string;
  providerName: string;
  value: string;
  onClose: () => void;
  onPick: (model: string) => void;
};

function ModelSheet({ visible, provider, providerName, value, onClose, onPick }: SheetProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { models, isLoading, error, retry } = useProviderModels(provider);
  const [query, setQuery] = useState("");
  const [custom, setCustom] = useState("");

  // Each time the sheet opens: clear the search, and show a custom ID in its own field
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setQuery("");
      setCustom(value && !models.some((m) => m.id === value) ? value : "");
    }
  }

  const q = query.trim().toLowerCase();
  const list = q ? models.filter((m) => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) : models;
  const customId = custom.trim();

  const renderRow = ({ item }: { item: ModelOption }) => {
    const selected = item.id === value;
    return (
      <PressableScale
        onPress={() => onPick(item.id)}
        scaleTo={0.98}
        feedback={false}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        style={[
          styles.row,
          { backgroundColor: selected ? t.brandSoft : t.surface, borderColor: selected ? t.brand : t.line },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} className="text-[15px] font-semibold text-ink dark:text-ink-dark">
            {item.label}
          </Text>
          <Text numberOfLines={1} className="mt-0.5 text-[12px] text-muted dark:text-muted-dark">
            {item.note ? `${item.note} · ${item.id}` : item.id}
          </Text>
        </View>
        {selected && <Ionicons name="checkmark-circle" size={22} color={t.brand} />}
      </PressableScale>
    );
  };

  const empty = isLoading ? (
    <View style={styles.state}>
      <ActivityIndicator color={t.brand} />
      <Text className="mt-3 text-[14px] text-muted dark:text-muted-dark">Loading {providerName} models…</Text>
    </View>
  ) : error ? (
    <View style={styles.state}>
      <Ionicons name="cloud-offline-outline" size={32} color={t.faint} />
      <Text className="mt-2 text-center text-[14px] text-muted dark:text-muted-dark">Couldn’t load the model list.</Text>
      <Text className="mt-2 text-[14px] font-semibold text-brand-600 dark:text-brand-400" onPress={retry}>
        Try again
      </Text>
    </View>
  ) : q ? (
    <Text className="py-6 text-center text-[14px] text-muted dark:text-muted-dark">No models match “{query}”.</Text>
  ) : undefined;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.fill}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityLabel="Close" />
        <KeyboardAvoidingView behavior="padding" style={styles.sheetWrap} pointerEvents="box-none">
          <View
            style={[
              styles.sheet,
              { backgroundColor: t.canvas, borderColor: t.line, paddingBottom: insets.bottom + 16 },
            ]}
          >
            <View style={[styles.grabber, { backgroundColor: t.line }]} />
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text className="text-[18px] font-bold text-ink dark:text-ink-dark">Choose a model</Text>
                <Text className="mt-0.5 text-[13px] text-muted dark:text-muted-dark">{providerName}</Text>
              </View>
              <IconButton icon="close" accessibilityLabel="Close" onPress={onClose} size={36} />
            </View>

            {models.length > 8 && (
              <View style={{ marginBottom: 12 }}>
                <TextField
                  icon="search"
                  placeholder="Search models"
                  value={query}
                  onChangeText={setQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
              </View>
            )}

            <FlatList
              data={list}
              keyExtractor={(m) => m.id}
              renderItem={renderRow}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
              ListEmptyComponent={empty}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              style={{ flexGrow: 0 }}
              initialNumToRender={20}
            />

            {/* Any model the list does not have */}
            <View style={[styles.custom, { borderTopColor: t.line }]}>
              <View style={{ flex: 1 }}>
                <TextField
                  icon="create-outline"
                  placeholder="Or type a model ID"
                  value={custom}
                  onChangeText={setCustom}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => customId && onPick(customId)}
                />
              </View>
              <Button title="Use" size="md" disabled={!customId} onPress={() => onPick(customId)} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: "rgba(0,0,0,0.45)" },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    maxHeight: "85%",
    paddingHorizontal: 16,
    paddingTop: 8,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
  },
  grabber: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, marginBottom: 10 },
  header: { flexDirection: "row", alignItems: "center", marginBottom: 14 },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 54,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  state: { alignItems: "center", paddingVertical: 28 },
  custom: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
