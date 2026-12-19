import { Ionicons } from '@expo/vector-icons';
import { createElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, radius, space } from './theme';

/** Optional date, for the web version: the browser's own date picker. `value` is "YYYY-MM-DD" or null. */
export function DateField({ value, onChange }: { value: string | null; onChange: (day: string | null) => void }) {
  return (
    <View style={styles.box}>
      <Ionicons name="calendar-outline" size={18} color={colors.primary} style={{ marginLeft: space.md }} />
      {createElement('input', {
        type: 'date',
        value: value ?? '',
        'aria-label': 'Date',
        onChange: (e: { target: { value: string } }) => onChange(e.target.value || null),
        style: {
          flex: 1,
          border: 'none',
          outline: 'none',
          background: 'transparent',
          fontSize: 16,
          color: colors.text,
          fontFamily: 'inherit',
          padding: '12px 8px',
          minWidth: 0,
        },
      })}
      {value ? (
        <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityLabel="Remove date" style={{ padding: space.sm }}>
          <Ionicons name="close-circle" size={20} color={colors.faint} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingRight: space.xs,
  },
});
