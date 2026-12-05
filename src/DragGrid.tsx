import React, { useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, ScrollView, StyleProp, Vibration, View, ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useTheme } from './theme';

/**
 * A wrapping grid inside its own ScrollView where a long press lifts an item and lets it be dragged
 * onto another item of the same group (e.g. pinned / regular / done notes). Dropping calls onMove.
 * Auto-scrolls when the finger is near the top or bottom edge.
 */
type Rect = { x: number; y: number; w: number; h: number };
type Drag = { id: string; rect: Rect; sx: number; sy: number; x: number; y: number };

const EDGE = 70;
const STEP = 14;

export default function DragGrid<T extends { id: string }>({
  items,
  group,
  renderItem,
  onMove,
  header,
  footer,
  style,
  contentStyle,
  gridStyle,
  cellStyle,
}: {
  items: T[];
  group: (t: T) => string;
  /** The item's card. It is placed in a cell that has cellStyle, so the card should fill the cell's width. */
  renderItem: (t: T) => React.ReactElement;
  onMove: (fromId: string, toId: string) => void;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  gridStyle?: StyleProp<ViewStyle>;
  cellStyle?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const refs = useRef<Record<string, View | null>>({});
  /** item rects in window coordinates, as measured at scroll offset startScroll */
  const rects = useRef<Record<string, Rect>>({});
  const startScroll = useRef(0);
  const scrollY = useRef(0);
  const contentH = useRef(0);
  const root = useRef<View | null>(null);
  const rootRect = useRef<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const scroller = useRef<ScrollView | null>(null);
  const finger = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const groupRef = useRef(group);
  groupRef.current = group;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const measureAll = () => {
    rects.current = {};
    startScroll.current = scrollY.current;
    root.current?.measureInWindow((x, y, w, h) => (rootRect.current = { x, y, w, h }));
    for (const [id, v] of Object.entries(refs.current))
      v?.measureInWindow((x, y, w, h) => {
        rects.current[id] = { x, y, w, h };
      });
  };

  const targetAt = (x: number, y: number, fromId: string) => {
    const from = itemsRef.current.find((t) => t.id === fromId);
    if (!from) return null;
    const group = groupRef.current;
    const g = group(from);
    const dy = scrollY.current - startScroll.current; // content moved up by dy since measuring
    for (const [id, r] of Object.entries(rects.current)) {
      if (id === fromId) continue;
      const ry = r.y - dy;
      if (x >= r.x && x <= r.x + r.w && y >= ry && y <= ry + r.h) {
        const t = itemsRef.current.find((i) => i.id === id);
        return t && group(t) === g ? id : null;
      }
    }
    return null;
  };

  // auto-scroll while dragging near an edge
  useEffect(() => {
    if (!drag) return;
    const timer = setInterval(() => {
      const f = finger.current;
      const d = dragRef.current;
      if (!f || !d) return;
      const top = rootRect.current.y;
      const bottom = top + rootRect.current.h;
      let step = 0;
      if (f.y < top + EDGE) step = -STEP;
      else if (f.y > bottom - EDGE) step = STEP;
      if (!step) return;
      const max = Math.max(0, contentH.current - rootRect.current.h);
      const next = Math.min(max, Math.max(0, scrollY.current + step));
      if (next === scrollY.current) return;
      scrollY.current = next;
      scroller.current?.scrollTo({ y: next, animated: false });
      setHover(targetAt(f.x, f.y, d.id));
    }, 16);
    return () => clearInterval(timer);
  }, [!!drag]);

  const makeGesture = (t: T) =>
    Gesture.Pan()
      .runOnJS(true)
      .activateAfterLongPress(400)
      .onStart((ev) => {
        measureAll();
        const v = refs.current[t.id];
        finger.current = { x: ev.absoluteX, y: ev.absoluteY };
        Vibration.vibrate(15);
        v?.measureInWindow((x, y, w, h) =>
          setDrag({ id: t.id, rect: { x, y, w, h }, sx: ev.absoluteX, sy: ev.absoluteY, x: ev.absoluteX, y: ev.absoluteY })
        );
      })
      .onUpdate((ev) => {
        finger.current = { x: ev.absoluteX, y: ev.absoluteY };
        setDrag((d) => (d ? { ...d, x: ev.absoluteX, y: ev.absoluteY } : d));
        setHover(targetAt(ev.absoluteX, ev.absoluteY, t.id));
      })
      .onEnd((ev) => {
        const to = targetAt(ev.absoluteX, ev.absoluteY, t.id);
        if (to) onMoveRef.current(t.id, to);
      })
      .onFinalize(() => {
        finger.current = null;
        setDrag(null);
        setHover(null);
      });

  // the cards and gestures don't change while dragging, so the many re-renders of a drag stay cheap
  const cards = useMemo(() => {
    const m: Record<string, React.ReactElement> = {};
    for (const t of items) m[t.id] = renderItem(t);
    return m;
  }, [items, renderItem]);
  const gestures = useMemo(() => {
    const m: Record<string, ReturnType<typeof makeGesture>> = {};
    for (const t of items) m[t.id] = makeGesture(t);
    return m;
  }, [items]);

  const dragged = drag ? items.find((t) => t.id === drag.id) : undefined;

  return (
    <View style={{ flex: 1 }} ref={root} collapsable={false}>
      <ScrollView
        ref={scroller}
        style={style}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!drag}
        scrollEventThrottle={16}
        onScroll={(e) => (scrollY.current = e.nativeEvent.contentOffset.y)}
        onContentSizeChange={(_, h) => (contentH.current = h)}
      >
        {header}
        <View style={gridStyle}>
          {items.map((t) => (
            <GestureDetector key={t.id} gesture={gestures[t.id]}>
              <View
                collapsable={false}
                ref={(v) => {
                  if (v) refs.current[t.id] = v;
                  else delete refs.current[t.id];
                }}
                style={[cellStyle, drag?.id === t.id && { opacity: 0.25 }]}
              >
                {cards[t.id]}
                {hover === t.id ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: -4,
                      bottom: -4,
                      left: -4,
                      right: -4,
                      borderRadius: 26,
                      borderWidth: 3,
                      borderColor: c.accent,
                    }}
                  />
                ) : null}
              </View>
            </GestureDetector>
          ))}
        </View>
        {footer}
      </ScrollView>
      {drag && dragged ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: drag.rect.w,
            // physical left → "start" (the app is forced RTL, where start is the right edge)
            start: I18nManager.isRTL
              ? rootRect.current.w - (drag.rect.x - rootRect.current.x + (drag.x - drag.sx)) - drag.rect.w
              : drag.rect.x - rootRect.current.x + (drag.x - drag.sx),
            top: drag.rect.y - rootRect.current.y + (drag.y - drag.sy),
            transform: [{ scale: 1.05 }, { rotate: '-2deg' }],
            elevation: 14,
            shadowColor: '#000',
            shadowOpacity: 0.3,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 6 },
            borderRadius: 22,
          }}
        >
          {cards[dragged.id]}
        </View>
      ) : null}
    </View>
  );
}
