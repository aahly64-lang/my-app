// 🧰 1.65.0: the tools tab – documents and cleaning (DocsTab) beside transit.
// Transit sits outside DocsTab, so a trip in progress survives opening a folder. Each side is built once, then kept.
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import DocsTab from './DocsTab';
import ToolsBar, { type ToolsSide } from './ToolsBar';
import TransitTab from './TransitTab';
import { ShownScope } from './perf';
import type { Outside } from '../transit/src/Outside';

type Props = Omit<React.ComponentProps<typeof DocsTab>, 'side' | 'setSide'> & { outside?: Outside };
const FLEX = { flex: 1 } as const;
const HIDDEN = { display: 'none' } as const;

function ToolsTab({ outside, ...props }: Props) {
  const [side, set] = useState<ToolsSide>('docs');
  const [transitSeen, setTransitSeen] = useState(false);
  const setSide = useCallback((next: ToolsSide) => {
    if (next === 'transit') setTransitSeen(true);
    set(next);
  }, []);
  const transit = side === 'transit';
  return (
    <View style={FLEX}>
      {/* The documents' own windows (saving a shared file, a shortcut) may open over transit too. */}
      <View style={transit ? HIDDEN : FLEX}>
        <DocsTab {...props} side={side} setSide={setSide} />
      </View>
      {transitSeen && (
        <View style={transit ? FLEX : HIDDEN}>
          <ToolsBar side={side} setSide={setSide} />
          <ShownScope shown={transit}>
            <TransitTab active={props.active !== false && transit} outside={outside} />
          </ShownScope>
        </View>
      )}
    </View>
  );
}
export default React.memo(ToolsTab);
