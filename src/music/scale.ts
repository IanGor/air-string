import type { NoteInfo } from '../types';

export const PENTATONIC_SCALE: NoteInfo[] = [
  { noteName: 'C3', freq: 130.81, hue: 262 },
  { noteName: 'D3', freq: 146.83, hue: 248 },
  { noteName: 'E3', freq: 164.81, hue: 232 },
  { noteName: 'G3', freq: 196.0, hue: 214 },
  { noteName: 'A3', freq: 220.0, hue: 198 },
  { noteName: 'C4', freq: 261.63, hue: 184 },
  { noteName: 'D4', freq: 293.66, hue: 170 },
  { noteName: 'E4', freq: 329.63, hue: 156 },
  { noteName: 'G4', freq: 392.0, hue: 192 },
  { noteName: 'A4', freq: 440.0, hue: 292 },
  { noteName: 'C5', freq: 523.25, hue: 320 },
  { noteName: 'D5', freq: 587.33, hue: 342 },
  { noteName: 'E5', freq: 659.25, hue: 38 },
];

const MIN_NORM_LEN = 0.12;
const MAX_NORM_LEN = 0.78;

export function mapLengthToNote(lengthPx: number, viewportWidth: number): NoteInfo {
  const safeWidth = Math.max(viewportWidth, 1);
  const ratio = lengthPx / safeWidth;
  const clamped = Math.min(Math.max(ratio, MIN_NORM_LEN), MAX_NORM_LEN);
  const normalized = (clamped - MIN_NORM_LEN) / (MAX_NORM_LEN - MIN_NORM_LEN);
  // Longer string -> lower note (index 0), shorter string -> higher note (last index)
  const inverted = 1 - normalized;
  const idx = Math.round(inverted * (PENTATONIC_SCALE.length - 1));
  return PENTATONIC_SCALE[Math.min(Math.max(idx, 0), PENTATONIC_SCALE.length - 1)];
}
