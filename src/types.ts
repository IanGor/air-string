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
  palmCenter: Point;
  isPinching: boolean;
  isFist: boolean;
  isIndexExtended: boolean;
  landmarks: Point[];
}

export interface NoteInfo {
  noteName: string;
  freq: number;
  hue: number;
}

export type CreationPhase = 'idle' | 'arming' | 'armed' | 'stretching';

export interface CreationPreview {
  phase: 'arming' | 'armed' | 'stretching';
  p1: Point;
  p2: Point;
  midpoint: Point;
  armProgress: number;
  length: number;
  note: NoteInfo | null;
}

export interface StringVibration {
  amplitude: number;
  phase: number;
  pluckPos: number;
  sign: number;
  glow: number;
}

export interface AirString {
  id: number;
  p1: Point;
  p2: Point;
  length: number;
  note: NoteInfo;
  vibration: StringVibration;
  createdAt: number;
  deleteProgress: number;
  deletePoint: Point | null;
}

export interface ClearAllState {
  active: boolean;
  progress: number;
  center: Point;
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
  noteName: string;
  hue: number;
}

export type AppState =
  | 'idle'
  | 'arming'
  | 'armed'
  | 'stretching'
  | 'ready'
  | 'deleting'
  | 'clearing_all';
