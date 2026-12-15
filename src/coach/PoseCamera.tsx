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
  state: 'camera' | 'model' | 'fps' | 'timing' | 'error' | 'recording' | 'novideo';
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
  /** 1.48.0: get the recorder ready (the "save video" switch is on) */
  video?: boolean;
  /** 1.48.0: record into this file ("" = stop) */
  recordTo?: string;
  /** 1.48.0 posing: "my best pose" drawn faintly (JSON, "" = none) */
  ghost?: string;
  onPose: (e: { nativeEvent: PoseEvent }) => void;
  onStatus: (e: { nativeEvent: PoseStatus }) => void;
}

// The native part exists only in builds from 1.44.0 on.
const mod = requireOptionalNativeModule<{
  warmup(): void;
  release(): void;
  analyzeVideo?(uri: string, fps: number, maxSec: number): Promise<string>;
  cancelVideo?(): void;
  exportVideo?(src: string, dst: string, overlay: string): Promise<boolean>;
  cancelExport?(): void;
  addListener?(name: string, fn: (e: { p: number }) => void): { remove(): void };
}>('PoseCamera');
export const poseCameraAvailable = !!mod;
export const videoAnalysisAvailable = !!mod?.analyzeVideo;
/** 1.48.0: this build can record set videos and draw the skeleton into a copy */
export const videoSaveAvailable = !!mod?.exportVideo;

/** 1.48.0: a copy of the set video with the skeleton + graph drawn in. false = cancelled / failed. */
export async function exportVideo(src: string, dst: string, overlay: string, onProgress: (p: number) => void): Promise<boolean> {
  if (!mod?.exportVideo) throw new Error('צריך להתקין את הגרסה החדשה של האפליקציה.');
  const sub = mod.addListener?.('onExportProgress', (e) => onProgress(e.p));
  try {
    return await mod.exportVideo(src.replace(/^file:\/\//, ''), dst.replace(/^file:\/\//, ''), overlay);
  } finally {
    sub?.remove();
  }
}
export function cancelExport() {
  try {
    mod?.cancelExport?.();
  } catch {}
}

export interface VideoPoses {
  w: number;
  h: number;
  durMs: number;
  cancelled: boolean;
  frames: { t: number; lm: number[] }[];
}

/** 1.45.0: body landmarks of a gallery video (on the phone). onProgress gets 0..1. */
export async function analyzeVideo(uri: string, onProgress: (p: number) => void, fps = 8, maxSec = 90): Promise<VideoPoses> {
  if (!mod?.analyzeVideo) throw new Error('צריך להתקין את הגרסה החדשה של האפליקציה.');
  const sub = mod.addListener?.('onVideoProgress', (e) => onProgress(e.p));
  try {
    const j = JSON.parse(await mod.analyzeVideo(uri, fps, maxSec));
    return { w: j.w, h: j.h, durMs: j.durMs, cancelled: !!j.cancelled, frames: (j.t as number[]).map((t, i) => ({ t, lm: j.lm[i] ?? [] })) };
  } finally {
    sub?.remove();
  }
}
export function cancelVideoAnalysis() {
  try {
    mod?.cancelVideo?.();
  } catch {}
}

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
