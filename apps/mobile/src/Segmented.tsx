import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "./colors";

/** Picks one of a few options. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  style,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; name: string }>;
  value: T;
  onChange: (next: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={[styles.track, { backgroundColor: c.inset }, style]}
    >
      {options.map(({ id, name }) => {
        const selected = id === value;
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => onChange(id)}
            style={[styles.option, selected && { backgroundColor: c.paper, boxShadow: c.shadowTap }]}
          >
            <Text
              style={[styles.text, { color: selected ? c.ink : c.muted }]}
              numberOfLines={1}
            >
              {name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: "row", padding: 4, borderRadius: 16 },
  option: { flex: 1, paddingVertical: 9, borderRadius: 12, alignItems: "center" },
  text: { fontSize: 13.5, fontFamily: "DMSans_500Medium" },
});
