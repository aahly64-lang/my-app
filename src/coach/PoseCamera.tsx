import { requireNativeView, requireOptionalNativeModule } from 'expo';
import React from 'react';
import { ViewStyle } from 'react-native';

export interface PoseEvent {
  lm: number[]; // 33 × (x, y, z, visibility), pixels of the shown frame; empty = nobody found
  w: number;
  h: number;
  t: number;
  lum: number;
  rot: number;
}
export interface PoseStatus {
  state: 'camera' | 'model' | 'fps' | 'error';
  msg: string;
  delegate: 'GPU' | 'CPU';
  model: 'full' | 'lite';
  fps: number;
  hot: boolean;
  front: boolean;
}

interface Props {
  style?: ViewStyle;
  active: boolean;
  front: boolean;
  color: string;
  labels: string; // JSON [{i, t, bad}]
  bad: number[];
  onPose: (e: { nativeEvent: PoseEvent }) => void;
  onStatus: (e: { nativeEvent: PoseStatus }) => void;
}

// The native part exists only in builds from 1.44.0 on.
export const poseCameraAvailable = !!requireOptionalNativeModule('PoseCamera');
const Native: React.ComponentType<Props> | null = poseCameraAvailable ? requireNativeView<Props>('PoseCamera') : null;

export default function PoseCamera(p: Props) {
  return Native ? <Native {...p} /> : null;
}
