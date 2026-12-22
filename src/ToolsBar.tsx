import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Palette, useThemedStyles } from './theme';

export type ToolsSide = 'docs' | 'clean' | 'transit';
const SIDES: [ToolsSide, string][] = [
  ['docs', '📁 מסמכים'],
  ['clean', '🧹 ניקוי'],
  ['transit', '🚌 תחבורה'],
];

/** The switch at the top of the tools tab. */
export default function ToolsBar({ side, setSide }: { side: ToolsSide; setSide: (side: ToolsSide) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.modeBar}>
      {SIDES.map(([k, label]) => (
        <TouchableOpacity
          key={k}
          accessibilityRole="tab"
          accessibilityState={{ selected: side === k }}
          style={[styles.modeBtn, side === k && styles.modeBtnOn]}
          onPress={() => setSide(k)}
        >
          <Text style={[styles.modeText, side === k && styles.modeTextOn]} numberOfLines={1} adjustsFontSizeToFit>
            {label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const makeStyles = (c: Palette) => ({
  modeBar: { flexDirection: 'row' as const, backgroundColor: c.subtle, borderRadius: 12, padding: 3, marginHorizontal: 16, marginTop: 10 },
  modeBtn: { flex: 1, height: 38, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const, paddingHorizontal: 4 },
  modeBtnOn: { backgroundColor: c.accent },
  modeText: { fontSize: 15, color: c.text, fontWeight: '700' as const },
  modeTextOn: { color: c.onAccent },
});
