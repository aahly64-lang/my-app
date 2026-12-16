// 🏆 Posing (1.48.0) – what is kept: "my best pose" per pose, the user's own poses, the stage routine and results.
import { readJson, writeJson } from '../storage';
import { MANDATORY, PoseRef } from './posing';

export const POSING_KEY = '@avi_coach_posing_v1';
const MAX_RESULTS = 200;

export interface PoseResult {
  id: string;
  at: number;
  pose: string;
  name: string;
  ms: number; // in the pose
  goodMs: number; // …with nothing to fix
  routine?: string; // the routine run this belongs to
}
export interface PosingData {
  refs: Record<string, PoseRef>;
  custom: { id: string; name: string }[];
  routine: string[];
  holdSec: number;
  prepSec: number; // (until 1.48.1; the routine now waits for the pose)
  auto: boolean; // 1.49.1: move on by itself after holdSec in the pose (false = only with ⏭)
  results: PoseResult[];
}
export const DEFAULT_POSING: PosingData = { refs: {}, custom: [], routine: MANDATORY, holdSec: 7, prepSec: 4, auto: true, results: [] };

export const loadPosing = async (): Promise<PosingData> => ({ ...DEFAULT_POSING, ...((await readJson<PosingData>(POSING_KEY)) ?? {}) });
export const savePosing = (d: PosingData) => writeJson(POSING_KEY, { ...d, results: d.results.slice(0, MAX_RESULTS) });
