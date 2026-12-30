export interface Point {
  x: number;
  y: number;
}

export interface CoverRect {
  drawWidth: number;
  drawHeight: number;
  offsetX: number;
  offsetY: number;
}

export interface TrackedHand {
  id: string;
  handedness: string;
  indexTip: Point;
  thumbTip: Point;
  pinchPoint: Point;
  isPinching: boolean;
  landmarks: Point[];
}

export interface NoteInfo {
  noteName: string;
  freq: number;
  hue: number;
}

export interface DraftString {
  p1: Point;
  p2: Point;
  length: number;
  note: NoteInfo;
}

export interface StringVibration {
  amplitude: number;
  phase: number;
  pluckPos: number;
  sign: number;
  glow: number;
}

export interface AirString {
  p1: Point;
  p2: Point;
  length: number;
  note: NoteInfo;
  vibration: StringVibration;
  createdAt: number;
}

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: number;
}

export interface PluckEvent {
  freq: number;
  velocity: number;
  pluckPos: number;
  pan: number;
}

export type AppState = 'idle' | 'stretching' | 'ready';
