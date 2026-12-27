// Speed helpers for the main screen (1.16.2): keep hidden parts from re-drawing, and measure tab switches.
import React, { createContext, useContext, useEffect, useRef } from 'react';
import { Modal, ModalProps, View } from 'react-native';
import { ErrorGuard } from './ErrorGuard';

/**
 * Is the page this sits in shown? (1.47.1) A popup (RN Modal) inside a hidden tab used to stay on screen
 * as an empty grey backdrop (its content is laid out under display:none). PaneModal hides it with its tab;
 * it comes back as it was when the tab is shown again.
 */
export const PaneShown = createContext(true);

/** Wraps a page that can be hidden (display:none) – popups inside it hide with it. */
export function ShownScope({ shown, children }: { shown: boolean; children: React.ReactNode }) {
  const parent = useContext(PaneShown);
  return <PaneShown.Provider value={parent && shown}>{children}</PaneShown.Provider>;
}

/** RN Modal that is shown only while its tab / sub-tab is shown. */
export function PaneModal(props: ModalProps) {
  const shown = useContext(PaneShown);
  return <Modal {...props} visible={(props.visible ?? true) && shown} />;
}

/**
 * A main tab's page. Built on the first visit, then kept (hidden) in the background.
 * While it stays hidden it is not re-drawn at all – even when the main screen changes (e.g. the timer ticking).
 * It always re-draws when it is shown, so its buttons get the latest state.
 */
export const Pane = React.memo(
  function Pane({ active, name, children }: { active: boolean; name: string; children: React.ReactNode }) {
    const first = useRef(true);
    useEffect(() => {
      if (!active) return;
      const wasFirst = first.current;
      first.current = false;
      requestAnimationFrame(() => recordTabShown(name, wasFirst));
    }, [active]);
    return (
      <View style={active ? { flex: 1 } : { display: 'none' }}>
        <ShownScope shown={active}>
          <ErrorGuard where={name}>{children}</ErrorGuard>
        </ShownScope>
      </View>
    );
  },
  (a, b) => !a.active && !b.active
);

/** Something that is closed (a popup / full screen) is not re-drawn while it stays closed. */
export const WhenOpen = React.memo(
  function WhenOpen({ open, close, children }: { open: boolean; close?: () => void; children: React.ReactNode }) {
    return (
      <ErrorGuard where="חלון" window={{ open, close }}>
        {children}
      </ErrorGuard>
    );
  },
  (a, b) => !a.open && !b.open
);

// ---------------------------------------------------------------- speed meter

export interface TabTiming {
  tab: string;
  ms: number;
  first: boolean;
  at: number;
}
let pressAt: { tab: string; t: number } | null = null;
const timings: TabTiming[] = [];

export function markTabPress(tab: string) {
  pressAt = { tab, t: Date.now() };
}

function recordTabShown(tab: string, first: boolean) {
  if (!pressAt || pressAt.tab !== tab) return; // opened by the app itself (start, search…), not a tap
  timings.unshift({ tab, ms: Date.now() - pressAt.t, first, at: Date.now() });
  timings.length = Math.min(timings.length, 15);
  pressAt = null;
}

export function tabTimings(): TabTiming[] {
  return timings;
}
