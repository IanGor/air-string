import { CLASSIC_ROCK_GUITAR_STRINGS } from '../music/scale';
import { closestPointOnSegment, segmentsIntersect } from '../string/airString';
import type { AirString, NoteInfo, PluckEvent, Point, TrackedHand } from '../types';

const FRET_SEMITONES = [0, 3, 5, 7];
const FRET_FRACTIONS = [0.23, 0.34, 0.45, 0.56];
const SELECT_MAX_DIST = 82;
const STRUM_COOLDOWN_MS = 155;
const STRUM_MIN_DY = 12;
const STRUM_MIN_SPEED = 290;
const MAX_JUMP_DIST = 280;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function computeNoteAtFret(
  openNote: NoteInfo,
  semitones: number,
): { freq: number; noteName: string; hue: number } {
  const freq = openNote.freq * Math.pow(2, semitones / 12);
  if (semitones === 0) {
    return { freq, noteName: openNote.noteName, hue: openNote.hue };
  }
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return {
    freq,
    noteName: `${name}${octave}`,
    hue: (openNote.hue + semitones * 6) % 360,
  };
}

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export class SoloGuitar {
  public strings: AirString[] = [];
  public fretXs: number[] = [];
  public fretLabels: string[] = FRET_SEMITONES.map((s) => `+${s}`);
  public selectedIndex: number | null = null;
  public selectedFret = 0;
  public selectedNote: { noteName: string; freq: number; hue: number } | null = null;
  public frettingPoint: Point | null = null;
  public leftHandId: string | null = null;
  public rightHandId: string | null = null;

  private prevRightPalm: Point | null = null;
  private prevRightIndex: Point | null = null;
  private rightFrames = 0;
  private lastStrumMs = 0;

  constructor(viewportWidth = 1280, viewportHeight = 720) {
    this.resize(viewportWidth, viewportHeight);
  }

  public resize(viewportWidth: number, viewportHeight: number): void {
    const x1 = viewportWidth * 0.12;
    const x2 = viewportWidth * 0.88;
    const yTop = viewportHeight * 0.24;
    const yBottom = viewportHeight * 0.78;
    const tilt = viewportHeight * 0.035;
    const count = CLASSIC_ROCK_GUITAR_STRINGS.length;

    this.fretXs = FRET_FRACTIONS.map((f) => viewportWidth * f);

    if (this.strings.length === count) {
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const baseY = yTop + (yBottom - yTop) * t;
        const p1: Point = { x: x1, y: baseY - tilt };
        const p2: Point = { x: x2, y: baseY + tilt };
        this.strings[i].p1 = p1;
        this.strings[i].p2 = p2;
        this.strings[i].length = dist(p1, p2);
      }
      return;
    }

    this.strings = CLASSIC_ROCK_GUITAR_STRINGS.map((note, i) => {
      const t = i / (count - 1);
      const baseY = yTop + (yBottom - yTop) * t;
      const p1: Point = { x: x1, y: baseY - tilt };
      const p2: Point = { x: x2, y: baseY + tilt };
      return {
        id: i,
        p1,
        p2,
        length: dist(p1, p2),
        note,
        vibration: {
          amplitude: 0,
          phase: 0,
          pluckPos: 0.5,
          sign: 1,
          glow: 0,
        },
        createdAt: 0,
        deleteProgress: 0,
        deletePoint: null,
      };
    });
  }

  public resetTracking(): void {
    this.prevRightPalm = null;
    this.prevRightIndex = null;
    this.rightFrames = 0;
    this.leftHandId = null;
    this.rightHandId = null;
    this.selectedIndex = null;
    this.selectedNote = null;
    this.frettingPoint = null;
  }

  public update(
    hands: TrackedHand[],
    dt: number,
    nowMs: number,
    viewportWidth: number,
    onPluck: (event: PluckEvent) => void,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    // Assign left (selector/fretting) and right (strumming) roles by screen X
    let leftHand: TrackedHand | null = null;
    let rightHand: TrackedHand | null = null;

    if (hands.length >= 2) {
      const sorted = [...hands].sort((a, b) => a.palmCenter.x - b.palmCenter.x);
      leftHand = sorted[0];
      rightHand = sorted[sorted.length - 1];
    } else if (hands.length === 1) {
      if (hands[0].palmCenter.x < viewportWidth * 0.58) {
        leftHand = hands[0];
      } else {
        rightHand = hands[0];
      }
    }

    this.leftHandId = leftHand?.id ?? null;
    this.rightHandId = rightHand?.id ?? null;

    // 1. Left hand selects the string and fret
    if (leftHand) {
      let bestIdx = -1;
      let bestDist = SELECT_MAX_DIST;
      let bestPoint: Point | null = null;

      for (let i = 0; i < this.strings.length; i++) {
        const s = this.strings[i];
        const closest = closestPointOnSegment(leftHand.indexTip, s.p1, s.p2);
        if (closest.dist < bestDist) {
          bestDist = closest.dist;
          bestIdx = i;
          bestPoint = closest.point;
        }
      }

      if (bestIdx >= 0 && bestPoint) {
        this.selectedIndex = bestIdx;
        this.frettingPoint = bestPoint;
        const x = leftHand.indexTip.x;
        let fret = 0;
        if (x > this.fretXs[2]) {
          fret = 3;
        } else if (x > this.fretXs[1]) {
          fret = 2;
        } else if (x > this.fretXs[0]) {
          fret = 1;
        }
        this.selectedFret = fret;
        this.selectedNote = computeNoteAtFret(this.strings[bestIdx].note, FRET_SEMITONES[fret]);
      } else {
        this.selectedIndex = null;
        this.frettingPoint = null;
        this.selectedNote = null;
      }
    } else {
      this.selectedIndex = null;
      this.frettingPoint = null;
      this.selectedNote = null;
    }

    // 2. Right hand strums ONLY the selected string
    if (rightHand) {
      this.rightFrames += 1;

      if (
        this.rightFrames >= 2 &&
        this.prevRightPalm &&
        this.prevRightIndex &&
        this.selectedIndex !== null &&
        this.selectedNote !== null &&
        nowMs - this.lastStrumMs >= STRUM_COOLDOWN_MS
      ) {
        const palmDy = rightHand.palmCenter.y - this.prevRightPalm.y;
        const palmDist = dist(this.prevRightPalm, rightHand.palmCenter);
        const palmSpeed = palmDist / safeDt;
        const vertSpeed = Math.abs(palmDy) / safeDt;

        if (palmDist <= MAX_JUMP_DIST) {
          let crossedAny = false;
          if (palmSpeed >= 120) {
            for (const s of this.strings) {
              if (
                segmentsIntersect(this.prevRightPalm, rightHand.palmCenter, s.p1, s.p2).hit ||
                segmentsIntersect(this.prevRightIndex, rightHand.indexTip, s.p1, s.p2).hit
              ) {
                crossedAny = true;
                break;
              }
            }
          }

          const rightZoneStrum =
            rightHand.palmCenter.x >= viewportWidth * 0.44 &&
            Math.abs(palmDy) >= STRUM_MIN_DY &&
            vertSpeed >= STRUM_MIN_SPEED;

          if (crossedAny || rightZoneStrum) {
            const target = this.strings[this.selectedIndex];
            const denom = Math.max(target.p2.x - target.p1.x, 1);
            const t = Math.min(Math.max((rightHand.palmCenter.x - target.p1.x) / denom, 0.08), 0.92);
            const hitPoint: Point = {
              x: target.p1.x + (target.p2.x - target.p1.x) * t,
              y: target.p1.y + (target.p2.y - target.p1.y) * t,
            };
            const velocity = Math.min(Math.max(Math.max(palmSpeed, vertSpeed) / 1250, 0.42), 1.0);
            const sign = palmDy >= 0 ? 1 : -1;

            target.vibration = {
              amplitude: Math.min(target.vibration.amplitude * 0.25 + velocity * 38, 44),
              phase: 0,
              pluckPos: t,
              sign,
              glow: 1.0,
            };

            this.lastStrumMs = nowMs;
            const pan = ((hitPoint.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.65;
            onPluck({
              stringId: target.id,
              point: hitPoint,
              freq: this.selectedNote.freq,
              velocity,
              pluckPos: t,
              pan,
              noteName: this.selectedNote.noteName,
              hue: this.selectedNote.hue,
            });
          }
        }
      }

      this.prevRightPalm = { ...rightHand.palmCenter };
      this.prevRightIndex = { ...rightHand.indexTip };
    } else {
      this.prevRightPalm = null;
      this.prevRightIndex = null;
      this.rightFrames = 0;
    }

    // 3. Decay vibrations on all 6 strings
    for (const s of this.strings) {
      const vib = s.vibration;
      vib.amplitude *= Math.exp(-3.1 * safeDt);
      vib.phase += safeDt * 50;
      vib.glow *= Math.exp(-4.0 * safeDt);
      if (vib.amplitude < 0.08) vib.amplitude = 0;
      if (vib.glow < 0.01) vib.glow = 0;
    }
  }
}
