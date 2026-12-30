import type { InstrumentMode, NoteInfo } from '../types';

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

export const ROCK_SCALE: NoteInfo[] = [
  { noteName: 'A2', freq: 110.0, hue: 350 },
  { noteName: 'C3', freq: 130.81, hue: 14 },
  { noteName: 'D3', freq: 146.83, hue: 32 },
  { noteName: 'E3', freq: 164.81, hue: 48 },
  { noteName: 'G3', freq: 196.0, hue: 186 },
  { noteName: 'A3', freq: 220.0, hue: 204 },
  { noteName: 'C4', freq: 261.63, hue: 274 },
  { noteName: 'D4', freq: 293.66, hue: 318 },
  { noteName: 'E4', freq: 329.63, hue: 344 },
];

export const AR_GAME_LANES: NoteInfo[] = [
  { noteName: 'A2', freq: 110.0, hue: 350 },
  { noteName: 'C3', freq: 130.81, hue: 24 },
  { noteName: 'D3', freq: 146.83, hue: 48 },
  { noteName: 'E3', freq: 164.81, hue: 190 },
];

export const CLASSIC_ROCK_GUITAR_STRINGS: NoteInfo[] = [
  { noteName: 'E2', freq: 82.41, hue: 350 },
  { noteName: 'A2', freq: 110.0, hue: 14 },
  { noteName: 'D3', freq: 146.83, hue: 32 },
  { noteName: 'G3', freq: 196.0, hue: 48 },
  { noteName: 'B3', freq: 246.94, hue: 188 },
  { noteName: 'E4', freq: 329.63, hue: 282 },
];

const MIN_NORM_LEN = 0.12;
const MAX_NORM_LEN = 0.78;

export function mapLengthToNote(
  lengthPx: number,
  viewportWidth: number,
  mode: InstrumentMode = 'rock',
): NoteInfo {
  const scale = mode === 'rock' ? ROCK_SCALE : PENTATONIC_SCALE;
  const safeWidth = Math.max(viewportWidth, 1);
  const ratio = lengthPx / safeWidth;
  const clamped = Math.min(Math.max(ratio, MIN_NORM_LEN), MAX_NORM_LEN);
  const normalized = (clamped - MIN_NORM_LEN) / (MAX_NORM_LEN - MIN_NORM_LEN);
  // Longer string -> lower note (index 0), shorter string -> higher note (last index)
  const inverted = 1 - normalized;
  const idx = Math.round(inverted * (scale.length - 1));
  return scale[Math.min(Math.max(idx, 0), scale.length - 1)];
}
