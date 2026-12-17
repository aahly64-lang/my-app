// 🩹 Rehab (1.50.0) – what is kept: the chosen injury, its stage, the pace setting and the pain log.
import { readJson, writeJson } from '../storage';

export const REHAB_KEY = '@avi_coach_rehab_v1';
const MAX_LOG = 300;

export interface RehabLog {
  id: string;
  at: number;
  injury: string;
  stage: number; // 0..2
  done: number; // sets done
  total: number; // sets in the session
  pain: number | null; // 0..10 after the session
  single?: string; // one exercise only
}
export interface RehabData {
  injury: string | null;
  stage: Record<string, number>;
  auto: boolean; // move on by itself after the rest (false = wait for ▶️)
  count: boolean; // count the reps out loud
  log: RehabLog[];
}
export const DEFAULT_REHAB: RehabData = { injury: null, stage: {}, auto: false, count: true, log: [] };

export const loadRehab = async (): Promise<RehabData> => ({ ...DEFAULT_REHAB, ...((await readJson<RehabData>(REHAB_KEY)) ?? {}) });
export const saveRehab = (d: RehabData) => writeJson(REHAB_KEY, { ...d, log: d.log.slice(0, MAX_LOG) });
