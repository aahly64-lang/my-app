// A full-screen layer inside the app's own window (1.44.4).
// The AI coach camera ran in a <Modal> (a separate pop-up window) and the camera only started after the
// app was left and reopened. Screens drawn here are part of the main window instead.

import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

let push: ((n: React.ReactNode) => void) | null = null;

/** Placed once at the root of the app (App.tsx), above everything else. */
export function RootOverlayHost() {
  const [node, setNode] = useState<React.ReactNode>(null);
  useEffect(() => {
    push = setNode;
    return () => {
      push = null;
    };
  }, []);
  return node ? (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {node}
    </View>
  ) : null;
}

/** Shows its children full-screen in the main window while it is mounted. */
export function RootOverlay({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    push?.(children);
  });
  useEffect(
    () => () => {
      push?.(null);
    },
    []
  );
  return null;
}
