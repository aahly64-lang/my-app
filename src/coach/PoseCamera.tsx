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
  state: 'camera' | 'model' | 'fps' | 'timing' | 'error';
  msg: string;
  delegate: 'GPU' | 'CPU';
  model: 'full' | 'lite';
  fps: number;
  hot: boolean;
  front: boolean;
  // ms from opening the camera (-1 = not yet): first camera frame, model ready, first body found
  camMs: number;
  modelMs: number;
  firstMs: number;
  loadMs: number; // reading the model file
  createMs: number; // building it (GPU / CPU)
  warm: boolean; // the model was ready before the screen opened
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
const mod = requireOptionalNativeModule<{ warmup(): void; release(): void }>('PoseCamera');
export const poseCameraAvailable = !!mod;

/** Prepare the body model + camera in the background (the coach tab was opened). */
export function poseWarmup() {
  try {
    mod?.warmup();
  } catch {}
}
/** Free the model's memory (the coach tab was left). */
export function poseRelease() {
  try {
    mod?.release();
  } catch {}
}
const Native: React.ComponentType<Props> | null = poseCameraAvailable ? requireNativeView<Props>('PoseCamera') : null;

export default function PoseCamera(p: Props) {
  return Native ? <Native {...p} /> : null;
}
