// Spoken feedback: few, short, prioritized messages – never a flood while lifting.

export type VoiceMode = 'rep' | 'end' | 'off';
/** how much the coach says (1.45.0): basic = only the main hint, rarely; pro = more hints, more often */
export type CoachLevel = 'basic' | 'normal' | 'pro';

const WORDS = [
  '',
  'אחת',
  'שתיים',
  'שלוש',
  'ארבע',
  'חמש',
  'שש',
  'שבע',
  'שמונה',
  'תשע',
  'עשר',
  'אחת עשרה',
  'שתים עשרה',
  'שלוש עשרה',
  'ארבע עשרה',
  'חמש עשרה',
  'שש עשרה',
  'שבע עשרה',
  'שמונה עשרה',
  'תשע עשרה',
  'עשרים',
];
export const countWord = (n: number) => WORDS[n] ?? String(n);

const TENS = ['', 'עשר', 'עשרים', 'שלושים', 'ארבעים', 'חמישים'];
/** 10 → "עשר שניות", 70 → "דקה ועשר שניות" (multiples of 10 s) */
export function secWord(sec: number): string {
  const m = Math.floor(sec / 60);
  const r = Math.round((sec % 60) / 10) * 10;
  const mw = m === 0 ? '' : m === 1 ? 'דקה' : m === 2 ? 'שתי דקות' : `${countWord(m)} דקות`;
  const sw = r ? `${TENS[r / 10]} שניות` : '';
  if (!mw) return sw;
  return sw ? `${mw} ו${sw}` : mw;
}

const GAPS: Record<CoachLevel, { cue: number; quality: number; cues: number }> = {
  basic: { cue: 30000, quality: 20000, cues: 1 },
  normal: { cue: 15000, quality: 10000, cues: 1 },
  pro: { cue: 8000, quality: 8000, cues: 2 },
};
const MIN_GAP = 1200; // between any two messages
const QUALITY_AFTER = 2500; // a picture problem is said only if it lasts

export class Voice {
  private lastAt = -1e9;
  private said = new Map<string, number>();
  private qMsg: string | null = null;
  private qSince = 0;

  level: CoachLevel = 'normal';
  /** the metronome talks: rep numbers are not said (hints still are) */
  quietCounts = false;

  constructor(
    public mode: VoiceMode,
    private speak: (text: string) => void
  ) {}

  private out(text: string, now: number) {
    this.lastAt = now;
    this.speak(text);
  }

  /** a message that is always said (goal reached, time is up) unless the voice is off */
  say(text: string, now: number) {
    if (this.mode === 'off') return;
    this.out(text, now);
  }

  onRep(count: number, cues: string[], now: number) {
    if (this.mode !== 'rep') return;
    const g = GAPS[this.level];
    const fresh = cues.filter((c) => now - (this.said.get(c) ?? -1e9) > g.cue).slice(0, g.cues);
    for (const c of fresh) this.said.set(c, now);
    const parts = [...(this.quietCounts ? [] : [countWord(count)]), ...fresh];
    if (fresh.length) this.out(parts.join('. '), now);
    else if (!this.quietCounts && now - this.lastAt > MIN_GAP) this.out(countWord(count), now);
  }

  /** hold exercises: the time every 10 s, and the form hint when it changes */
  onHold(sec: number, cue: string | null, now: number) {
    if (this.mode !== 'rep') return;
    const g = GAPS[this.level];
    if (cue && now - (this.said.get(cue) ?? -1e9) > g.cue && now - this.lastAt > MIN_GAP) {
      this.said.set(cue, now);
      this.out(cue, now);
      return;
    }
    const tick = Math.floor(sec / 10) * 10;
    if (tick >= 10 && tick !== this.lastTick) {
      this.lastTick = tick;
      if (now - this.lastAt > MIN_GAP) this.out(secWord(tick), now);
    }
  }
  private lastTick = 0;

  onQuality(msg: string | null, now: number) {
    if (msg !== this.qMsg) {
      this.qMsg = msg;
      this.qSince = now;
      return;
    }
    if (!msg || this.mode !== 'rep' || now - this.qSince < QUALITY_AFTER) return;
    if (now - (this.said.get(msg) ?? -1e9) < GAPS[this.level].quality || now - this.lastAt < MIN_GAP) return;
    this.said.set(msg, now);
    this.out(msg.split(' – ')[0], now);
  }

  onHoldEnd(sec: number, now: number) {
    if (this.mode === 'off') return;
    this.out(`סיימת. ${sec} שניות`, now);
  }

  onEnd(total: number, full: number, topIssue: string | null, now: number) {
    if (this.mode === 'off') return;
    let t = `הסט הסתיים. ${total} חזרות`;
    if (full !== total) t += `, ${full} מלאות`;
    if (this.mode === 'end' && topIssue) t += `. ${topIssue}`;
    this.out(t, now);
  }
}
