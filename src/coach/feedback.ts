// Spoken feedback: few, short, prioritized messages – never a flood while lifting.

export type VoiceMode = 'rep' | 'end' | 'off';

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

const SAME_CUE_GAP = 15000; // the same hint at most every 15 s
const MIN_GAP = 1200; // between any two messages
const QUALITY_GAP = 10000;
const QUALITY_AFTER = 2500; // a picture problem is said only if it lasts

export class Voice {
  private lastAt = -1e9;
  private said = new Map<string, number>();
  private qMsg: string | null = null;
  private qSince = 0;

  constructor(
    public mode: VoiceMode,
    private speak: (text: string) => void
  ) {}

  private out(text: string, now: number) {
    this.lastAt = now;
    this.speak(text);
  }

  onRep(count: number, cues: string[], now: number) {
    if (this.mode !== 'rep') return;
    const cue = cues.find((c) => now - (this.said.get(c) ?? -1e9) > SAME_CUE_GAP);
    if (cue) {
      this.said.set(cue, now);
      this.out(`${countWord(count)}. ${cue}`, now);
    } else if (now - this.lastAt > MIN_GAP) this.out(countWord(count), now);
  }

  onQuality(msg: string | null, now: number) {
    if (msg !== this.qMsg) {
      this.qMsg = msg;
      this.qSince = now;
      return;
    }
    if (!msg || this.mode !== 'rep' || now - this.qSince < QUALITY_AFTER) return;
    if (now - (this.said.get(msg) ?? -1e9) < QUALITY_GAP || now - this.lastAt < MIN_GAP) return;
    this.said.set(msg, now);
    this.out(msg.split(' – ')[0], now);
  }

  onEnd(total: number, full: number, topIssue: string | null, now: number) {
    if (this.mode === 'off') return;
    let t = `הסט הסתיים. ${total} חזרות`;
    if (full !== total) t += `, ${full} מלאות`;
    if (this.mode === 'end' && topIssue) t += `. ${topIssue}`;
    this.out(t, now);
  }
}
