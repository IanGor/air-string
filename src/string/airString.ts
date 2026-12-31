import { CLASSIC_ROCK_GUITAR_STRINGS, mapLengthToNote } from '../music/scale';
import type { MotionTracker } from '../vision/motionTracker';
import type {
  AirString,
  AppState,
  ClearAllState,
  CreationPhase,
  CreationPreview,
  InstrumentMode,
  NoteInfo,
  PluckEvent,
  Point,
  RippleEffect,
  SparkParticle,
  TrackedHand,
} from '../types';

const ARM_HOLD_MS = 150;
const STRETCH_START_LENGTH = 135;
const MIN_COMMIT_LENGTH = 140;
const PINCH_DROP_TOLERANCE_MS = 90;
const CREATION_GRACE_MS = 380;

const PLUCK_COOLDOWN_MS = 160;
const MIN_MOVE_DIST = 4;
const MAX_MOVE_DIST = 240;
const MIN_PLUCK_SPEED = 180;

const SINGLE_DELETE_HOLD_MS = 700;
const CLEAR_ALL_HOLD_MS = 1000;
const CLEAR_ALL_COOLDOWN_MS = 600;
const FIST_STRING_HIT_RADIUS = 56;

const GAME_PLUCK_COOLDOWN_MS = 210;
const RETURN_LOCKOUT_MS = 750;
const GAME_MIN_MOVE_DIST = 3;
const GAME_MAX_MOVE_DIST = 280;
const GAME_MIN_SLASH_SPEED = 95;
const GAME_TAP_RADIUS = 54;
const GAME_TAP_EXIT_RADIUS = 78;

const KIDS_MOTION_TRIGGER = 0.15;
const KIDS_MOTION_REARM = 0.06;
const KIDS_FREE_COOLDOWN_MS = 320;
const KIDS_GAME_COOLDOWN_MS = 380;

const MAX_SPARKS = 160;
const MAX_RIPPLES = 24;
const MAX_TRAIL_POINTS = 9;

interface SegmentHit {
  hit: boolean;
  t: number;
  point: Point;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

export function closestPointOnSegment(
  p: Point,
  a: Point,
  b: Point,
): { point: Point; dist: number; t: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) {
    return { point: { ...a }, dist: dist(p, a), t: 0 };
  }
  const t = Math.min(Math.max(((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq, 0), 1);
  const point = { x: a.x + abx * t, y: a.y + aby * t };
  return { point, dist: dist(p, point), t };
}

export function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): SegmentHit {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-6) {
    return { hit: false, t: 0, point: { x: 0, y: 0 } };
  }

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const u = (qpx * sy - qpy * sx) / denom;
  const t = (qpx * ry - qpy * rx) / denom;

  if (u >= 0 && u <= 1 && t >= 0 && t <= 1) {
    return {
      hit: true,
      t,
      point: {
        x: b1.x + t * sx,
        y: b1.y + t * sy,
      },
    };
  }

  return { hit: false, t: 0, point: { x: 0, y: 0 } };
}

interface StretchSnapshot {
  p1: Point;
  p2: Point;
  length: number;
  note: NoteInfo;
}

interface GameLaneState {
  lastHitMs: number;
  lastDirX: number;
  insideRing: boolean;
}

interface KidsMotionState {
  armed: boolean;
  lastHitMs: number;
}

export class StringController {
  public strings: AirString[] = [];
  public preview: CreationPreview | null = null;
  public clearAll: ClearAllState = { active: false, progress: 0, center: { x: 0, y: 0 } };
  public sparks: SparkParticle[] = [];
  public ripples: RippleEffect[] = [];
  public trails = new Map<string, Point[]>();

  private nextId = 1;
  private creationPhase: CreationPhase = 'idle';
  private armElapsedMs = 0;
  private pinchDroppedMs = 0;
  private lastStretch: StretchSnapshot | null = null;
  private graceUntil = 0;

  private prevIndexTips = new Map<string, Point>();
  private prevPalmCenters = new Map<string, Point>();
  private prevMiddleTips = new Map<string, Point>();
  private consecutiveFrames = new Map<string, number>();
  private lastPluckByHandString = new Map<string, number>();
  private gameLaneStates = new Map<string, GameLaneState>();
  private kidsFreeStates = new Map<number, KidsMotionState>();
  private kidsGameStates = new Map<number, KidsMotionState>();

  private clearAllElapsedMs = 0;
  private clearAllCooldownUntil = 0;

  public getState(): AppState {
    if (this.clearAll.active) return 'clearing_all';
    if (this.strings.some((s) => s.deleteProgress > 0.02)) return 'deleting';
    if (this.creationPhase === 'stretching') return 'stretching';
    if (this.creationPhase === 'armed') return 'armed';
    if (this.creationPhase === 'arming') return 'arming';
    return this.strings.length > 0 ? 'ready' : 'idle';
  }

  public clearAllStrings(): void {
    for (const s of this.strings) {
      this.spawnSparksAlongString(s, 355, 10);
    }
    this.strings = [];
    this.resetCreation();
    this.resetClearAll();
    this.lastPluckByHandString.clear();
    this.gameLaneStates.clear();
    this.kidsFreeStates.clear();
  }

  public spawnBurst(origin: Point, hue: number, count: number, intensity = 0.85): void {
    this.spawnSparks(origin, hue, count, intensity);
    this.spawnRipple(origin, hue, 42 + intensity * 46);
  }

  public updateSoloEffects(hands: TrackedHand[], dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.resetCreation();
    this.resetClearAll();
    this.trackHandsAndTrails(hands, true);
    this.updateEffectsOnly(safeDt);
  }

  public loadClassicRockGuitar(
    viewportWidth: number,
    viewportHeight: number,
    nowMs: number,
  ): void {
    this.strings = [];
    this.resetCreation();
    this.resetClearAll();
    this.lastPluckByHandString.clear();

    const x1 = viewportWidth * 0.15;
    const x2 = viewportWidth * 0.85;
    const yTop = viewportHeight * 0.28;
    const yBottom = viewportHeight * 0.78;
    const tiltOffset = viewportHeight * 0.04;
    const count = CLASSIC_ROCK_GUITAR_STRINGS.length;

    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0.5;
      const baseY = yTop + (yBottom - yTop) * t;
      const p1: Point = { x: x1, y: baseY - tiltOffset };
      const p2: Point = { x: x2, y: baseY + tiltOffset };
      const note = CLASSIC_ROCK_GUITAR_STRINGS[i];

      this.strings.push({
        id: this.nextId++,
        p1,
        p2,
        length: dist(p1, p2),
        note,
        vibration: {
          amplitude: 10,
          phase: 0,
          pluckPos: 0.5,
          sign: i % 2 === 0 ? 1 : -1,
          glow: 0.8,
        },
        createdAt: nowMs,
        deleteProgress: 0,
        deletePoint: null,
      });

      this.spawnSparks(midpoint(p1, p2), note.hue, 8, 0.55);
    }

    this.graceUntil = nowMs + 350;
  }

  private resetCreation(): void {
    this.creationPhase = 'idle';
    this.armElapsedMs = 0;
    this.pinchDroppedMs = 0;
    this.lastStretch = null;
    this.preview = null;
  }

  private resetClearAll(): void {
    this.clearAllElapsedMs = 0;
    this.clearAll = { active: false, progress: 0, center: this.clearAll.center };
  }

  public update(
    hands: TrackedHand[],
    dt: number,
    nowMs: number,
    viewportWidth: number,
    instrumentMode: InstrumentMode,
    onPluck: (event: PluckEvent) => void,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const dtMs = safeDt * 1000;

    this.trackHandsAndTrails(hands, false);

    this.updateCreation(hands, dtMs, nowMs, viewportWidth, instrumentMode, onPluck);
    this.updateDeletion(hands, dtMs, nowMs);

    if (
      this.creationPhase === 'idle' &&
      this.strings.length > 0 &&
      nowMs >= this.graceUntil &&
      !this.clearAll.active
    ) {
      this.checkStringPlucks(hands, this.strings, safeDt, nowMs, viewportWidth, 'free', onPluck);
    }

    for (const hand of hands) {
      this.prevIndexTips.set(hand.id, { ...hand.indexTip });
      this.prevPalmCenters.set(hand.id, { ...hand.palmCenter });
      this.prevMiddleTips.set(hand.id, { ...hand.middleTip });
    }

    this.updateVibrationsAndEffects(safeDt);
  }

  public updateKidsFreeMotion(
    motion: MotionTracker,
    canvasWidth: number,
    canvasHeight: number,
    nowMs: number,
    onPluck: (event: PluckEvent) => void,
  ): void {
    for (const s of this.strings) {
      let state = this.kidsFreeStates.get(s.id);
      if (!state) {
        state = { armed: true, lastHitMs: -Infinity };
        this.kidsFreeStates.set(s.id, state);
      }

      const sample = motion.sampleSegment(s.p1, s.p2, 26, canvasWidth, canvasHeight);
      if (sample.energy < KIDS_MOTION_REARM) {
        state.armed = true;
        continue;
      }

      if (
        !state.armed ||
        sample.energy < KIDS_MOTION_TRIGGER ||
        nowMs - state.lastHitMs < KIDS_FREE_COOLDOWN_MS
      ) {
        continue;
      }

      state.armed = false;
      state.lastHitMs = nowMs;

      const velocity = Math.min(Math.max(0.45 + sample.energy * 1.1, 0.45), 1.0);
      s.vibration = {
        amplitude: Math.min(s.vibration.amplitude * 0.25 + velocity * 34, 42),
        phase: 0,
        pluckPos: Math.min(Math.max(sample.t, 0.08), 0.92),
        sign: Math.random() < 0.5 ? 1 : -1,
        glow: 1.0,
      };

      this.spawnSparks(sample.point, s.note.hue, 12, velocity);
      this.spawnRipple(sample.point, s.note.hue, 48 + velocity * 36);

      const pan = ((sample.point.x / Math.max(canvasWidth, 1)) * 2 - 1) * 0.7;
      onPluck({
        stringId: s.id,
        point: sample.point,
        freq: s.note.freq,
        velocity,
        pluckPos: Math.min(Math.max(sample.t, 0.08), 0.92),
        pan,
        noteName: s.note.noteName,
        hue: s.note.hue,
      });
    }
  }

  public updateKidsGameMotion(
    motion: MotionTracker,
    gameStrings: AirString[],
    hitY: number,
    canvasWidth: number,
    canvasHeight: number,
    nowMs: number,
    onPluck: (event: PluckEvent) => void,
  ): void {
    for (const s of gameStrings) {
      let state = this.kidsGameStates.get(s.id);
      if (!state) {
        state = { armed: true, lastHitMs: -Infinity };
        this.kidsGameStates.set(s.id, state);
      }

      const ringCenter: Point = { x: s.p1.x, y: hitY };
      const energy = motion.sampleCircle(ringCenter.x, ringCenter.y, 56, canvasWidth, canvasHeight);

      if (energy < KIDS_MOTION_REARM) {
        state.armed = true;
        continue;
      }

      if (
        !state.armed ||
        energy < KIDS_MOTION_TRIGGER ||
        nowMs - state.lastHitMs < KIDS_GAME_COOLDOWN_MS
      ) {
        continue;
      }

      state.armed = false;
      state.lastHitMs = nowMs;

      const velocity = Math.min(Math.max(0.5 + energy * 1.1, 0.5), 1.0);
      const pluckT = Math.min(Math.max((hitY - s.p1.y) / Math.max(s.p2.y - s.p1.y, 1), 0.1), 0.9);
      s.vibration = {
        amplitude: Math.min(s.vibration.amplitude * 0.25 + velocity * 36, 44),
        phase: 0,
        pluckPos: pluckT,
        sign: 1,
        glow: 1.0,
      };

      this.spawnSparks(ringCenter, s.note.hue, 14, velocity);
      this.spawnRipple(ringCenter, s.note.hue, 56 + velocity * 40);

      const pan = ((ringCenter.x / Math.max(canvasWidth, 1)) * 2 - 1) * 0.72;
      onPluck({
        stringId: s.id,
        point: ringCenter,
        freq: s.note.freq,
        velocity,
        pluckPos: pluckT,
        pan,
        noteName: s.note.noteName,
        hue: s.note.hue,
      });
    }
  }

  public updateGamePlucks(
    hands: TrackedHand[],
    gameStrings: AirString[],
    hitY: number,
    dt: number,
    nowMs: number,
    viewportWidth: number,
    onPluck: (event: PluckEvent) => void,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    this.resetCreation();
    this.resetClearAll();
    this.trackHandsAndTrails(hands, true);

    for (const hand of hands) {
      if ((this.consecutiveFrames.get(hand.id) ?? 0) < 2) continue;

      const prevPalm = this.prevPalmCenters.get(hand.id);
      const prevMid = this.prevMiddleTips.get(hand.id);
      if (!prevPalm || !prevMid) continue;

      const palmDist = dist(prevPalm, hand.palmCenter);
      const midDist = dist(prevMid, hand.middleTip);
      const palmSpeed = palmDist / safeDt;
      const midSpeed = midDist / safeDt;

      const canPalmSlash =
        palmDist >= GAME_MIN_MOVE_DIST &&
        palmDist <= GAME_MAX_MOVE_DIST &&
        palmSpeed >= GAME_MIN_SLASH_SPEED;
      const canMidSlash =
        midDist >= GAME_MIN_MOVE_DIST &&
        midDist <= GAME_MAX_MOVE_DIST &&
        midSpeed >= GAME_MIN_SLASH_SPEED;

      for (const s of gameStrings) {
        const key = `game:${hand.id}:${s.id}`;
        let laneState = this.gameLaneStates.get(key);
        if (!laneState) {
          laneState = { lastHitMs: -Infinity, lastDirX: 0, insideRing: false };
          this.gameLaneStates.set(key, laneState);
        }

        const ringCenter: Point = { x: s.p1.x, y: hitY };
        const palmCurrD = dist(hand.palmCenter, ringCenter);
        const midCurrD = dist(hand.middleTip, ringCenter);

        // Ring hysteresis: stay latched inside until BOTH palm and middle fingertip exit
        if (laneState.insideRing && palmCurrD > GAME_TAP_EXIT_RADIUS && midCurrD > GAME_TAP_EXIT_RADIUS) {
          laneState.insideRing = false;
        }

        let triggered = false;
        let isRingTap = false;
        let hitPoint: Point = { ...ringCenter };
        let pluckT = 0.5;
        let moveX = hand.palmCenter.x - prevPalm.x;
        let moveY = hand.palmCenter.y - prevPalm.y;
        let speed = palmSpeed;

        // 1. Whole-hand slash across string (palm or middle fingertip)
        if (canPalmSlash) {
          const hit = segmentsIntersect(prevPalm, hand.palmCenter, s.p1, s.p2);
          if (hit.hit) {
            triggered = true;
            hitPoint = hit.point;
            pluckT = hit.t;
            moveX = hand.palmCenter.x - prevPalm.x;
            moveY = hand.palmCenter.y - prevPalm.y;
            speed = palmSpeed;
          }
        }
        if (!triggered && canMidSlash) {
          const hit = segmentsIntersect(prevMid, hand.middleTip, s.p1, s.p2);
          if (hit.hit) {
            triggered = true;
            hitPoint = hit.point;
            pluckT = hit.t;
            moveX = hand.middleTip.x - prevMid.x;
            moveY = hand.middleTip.y - prevMid.y;
            speed = midSpeed;
          }
        }

        if (triggered) {
          const dirX = Math.abs(moveX) >= 2 ? (moveX > 0 ? 1 : -1) : 0;
          // Suppress return stroke crossing back over the same lane within RETURN_LOCKOUT_MS
          if (
            dirX !== 0 &&
            laneState.lastDirX !== 0 &&
            dirX === -laneState.lastDirX &&
            nowMs - laneState.lastHitMs < RETURN_LOCKOUT_MS
          ) {
            laneState.lastDirX = 0;
            continue;
          }
          if (nowMs - laneState.lastHitMs < GAME_PLUCK_COOLDOWN_MS) {
            continue;
          }
          laneState.lastHitMs = nowMs;
          laneState.lastDirX = dirX;
        } else {
          // 2. Direct target-ring tap (strictly edge-triggered by hysteresis)
          const enteredRing = palmCurrD <= GAME_TAP_RADIUS || midCurrD <= GAME_TAP_RADIUS;
          if (!enteredRing || laneState.insideRing || nowMs - laneState.lastHitMs < GAME_PLUCK_COOLDOWN_MS) {
            continue;
          }
          isRingTap = true;
          triggered = true;
          hitPoint = { ...ringCenter };
          pluckT = Math.min(Math.max((hitY - s.p1.y) / Math.max(s.p2.y - s.p1.y, 1), 0.1), 0.9);
          if (midCurrD <= GAME_TAP_RADIUS && palmCurrD > GAME_TAP_RADIUS) {
            moveX = hand.middleTip.x - prevMid.x;
            moveY = hand.middleTip.y - prevMid.y;
            speed = Math.max(midSpeed, 420);
          } else {
            speed = Math.max(palmSpeed, 420);
          }
          laneState.insideRing = true;
          laneState.lastHitMs = nowMs;
          laneState.lastDirX = 0;
        }

        if (!triggered) continue;

        const velocity = Math.min(Math.max(speed / 1200, 0.42), 1.0);
        const sx = s.p2.x - s.p1.x;
        const sy = s.p2.y - s.p1.y;
        const cross = sx * moveY - sy * moveX;
        const sign = isRingTap ? 1 : cross >= 0 ? 1 : -1;

        s.vibration = {
          amplitude: Math.min(s.vibration.amplitude * 0.35 + velocity * 36, 44),
          phase: 0,
          pluckPos: Math.min(Math.max(pluckT, 0.06), 0.94),
          sign,
          glow: 1.0,
        };

        this.spawnSparks(hitPoint, s.note.hue, Math.round(10 + velocity * 6), velocity);
        this.spawnRipple(hitPoint, s.note.hue, 44 + velocity * 44);

        const pan = ((hitPoint.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.75;
        onPluck({
          stringId: s.id,
          point: hitPoint,
          freq: s.note.freq,
          velocity,
          pluckPos: Math.min(Math.max(pluckT, 0.05), 0.95),
          pan,
          noteName: s.note.noteName,
          hue: s.note.hue,
        });
      }
    }

    for (const hand of hands) {
      this.prevIndexTips.set(hand.id, { ...hand.indexTip });
      this.prevPalmCenters.set(hand.id, { ...hand.palmCenter });
      this.prevMiddleTips.set(hand.id, { ...hand.middleTip });
    }

    this.updateEffectsOnly(safeDt);
  }

  private trackHandsAndTrails(hands: TrackedHand[], inGame: boolean): void {
    const seenIds = new Set<string>();
    for (const hand of hands) {
      seenIds.add(hand.id);
      this.consecutiveFrames.set(hand.id, (this.consecutiveFrames.get(hand.id) ?? 0) + 1);

      const shouldTrail = inGame || hand.isIndexExtended;
      const trailPoint = inGame ? hand.palmCenter : hand.indexTip;

      if (shouldTrail) {
        const trail = this.trails.get(hand.id) ?? [];
        trail.push({ ...trailPoint });
        if (trail.length > MAX_TRAIL_POINTS) {
          trail.shift();
        }
        this.trails.set(hand.id, trail);
      } else {
        const trail = this.trails.get(hand.id);
        if (trail && trail.length > 0) {
          trail.shift();
          if (trail.length === 0) {
            this.trails.delete(hand.id);
          }
        }
      }
    }

    for (const id of Array.from(this.consecutiveFrames.keys())) {
      if (!seenIds.has(id)) {
        this.consecutiveFrames.delete(id);
        this.prevIndexTips.delete(id);
        this.prevPalmCenters.delete(id);
        this.prevMiddleTips.delete(id);
        this.trails.delete(id);
      }
    }
  }

  private updateCreation(
    hands: TrackedHand[],
    dtMs: number,
    nowMs: number,
    viewportWidth: number,
    instrumentMode: InstrumentMode,
    onPluck: (event: PluckEvent) => void,
  ): void {
    const pinchingHands = hands.filter((hand) => hand.isPinching);
    const hasTwoPinches = pinchingHands.length >= 2;
    const armThresholdPx = Math.min(Math.max(viewportWidth * 0.13, 95), 170);

    let p1: Point | null = null;
    let p2: Point | null = null;
    let length = 0;
    let mid: Point = { x: 0, y: 0 };

    if (hasTwoPinches) {
      const h1 = pinchingHands[0];
      const h2 = pinchingHands[1];
      p1 = h1.pinchPoint.x <= h2.pinchPoint.x ? h1.pinchPoint : h2.pinchPoint;
      p2 = h1.pinchPoint.x <= h2.pinchPoint.x ? h2.pinchPoint : h1.pinchPoint;
      length = dist(p1, p2);
      mid = midpoint(p1, p2);
    }

    switch (this.creationPhase) {
      case 'idle': {
        this.preview = null;
        if (hasTwoPinches && p1 && p2 && length <= armThresholdPx) {
          this.creationPhase = 'arming';
          this.armElapsedMs = dtMs;
          this.preview = {
            phase: 'arming',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress: Math.min(this.armElapsedMs / ARM_HOLD_MS, 1),
            length,
            note: null,
          };
        }
        break;
      }

      case 'arming': {
        if (!hasTwoPinches || !p1 || !p2 || length > armThresholdPx * 1.35) {
          this.resetCreation();
          break;
        }
        this.armElapsedMs += dtMs;
        const armProgress = Math.min(this.armElapsedMs / ARM_HOLD_MS, 1);
        if (armProgress >= 1) {
          this.creationPhase = 'armed';
          this.pinchDroppedMs = 0;
          this.spawnSparks(mid, 174, 8, 0.45);
          this.preview = {
            phase: 'armed',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress: 1,
            length,
            note: null,
          };
        } else {
          this.preview = {
            phase: 'arming',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress,
            length,
            note: null,
          };
        }
        break;
      }

      case 'armed': {
        if (!hasTwoPinches || !p1 || !p2) {
          this.pinchDroppedMs += dtMs;
          if (this.pinchDroppedMs > PINCH_DROP_TOLERANCE_MS) {
            this.resetCreation();
          }
          break;
        }
        this.pinchDroppedMs = 0;

        if (length >= STRETCH_START_LENGTH) {
          const note = mapLengthToNote(length, viewportWidth, instrumentMode);
          this.creationPhase = 'stretching';
          this.lastStretch = {
            p1: { ...p1 },
            p2: { ...p2 },
            length,
            note,
          };
          this.preview = {
            phase: 'stretching',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress: 1,
            length,
            note,
          };
        } else {
          this.preview = {
            phase: 'armed',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress: 1,
            length,
            note: null,
          };
        }
        break;
      }

      case 'stretching': {
        if (hasTwoPinches && p1 && p2) {
          this.pinchDroppedMs = 0;
          const note = mapLengthToNote(length, viewportWidth, instrumentMode);
          this.lastStretch = {
            p1: { ...p1 },
            p2: { ...p2 },
            length,
            note,
          };
          this.preview = {
            phase: 'stretching',
            p1: { ...p1 },
            p2: { ...p2 },
            midpoint: mid,
            armProgress: 1,
            length,
            note,
          };
        } else {
          this.pinchDroppedMs += dtMs;
          if (this.pinchDroppedMs >= PINCH_DROP_TOLERANCE_MS) {
            if (this.lastStretch && this.lastStretch.length >= MIN_COMMIT_LENGTH) {
              const s = this.lastStretch;
              const strMid = midpoint(s.p1, s.p2);
              const pan = ((strMid.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.7;

              const newString: AirString = {
                id: this.nextId++,
                p1: { ...s.p1 },
                p2: { ...s.p2 },
                length: s.length,
                note: s.note,
                vibration: {
                  amplitude: 16,
                  phase: 0,
                  pluckPos: 0.5,
                  sign: 1,
                  glow: 0.9,
                },
                createdAt: nowMs,
                deleteProgress: 0,
                deletePoint: null,
              };
              this.strings.push(newString);
              this.graceUntil = nowMs + CREATION_GRACE_MS;
              this.spawnSparks(strMid, s.note.hue, 14, 0.75);
              this.spawnRipple(strMid, s.note.hue, 58);
              onPluck({
                stringId: newString.id,
                point: strMid,
                freq: s.note.freq,
                velocity: 0.34,
                pluckPos: 0.5,
                pan,
                noteName: s.note.noteName,
                hue: s.note.hue,
              });
            }
            this.resetCreation();
          }
        }
        break;
      }
    }
  }

  private updateDeletion(hands: TrackedHand[], dtMs: number, nowMs: number): void {
    const decayRate = dtMs / 300;

    if (this.creationPhase !== 'idle' || this.strings.length === 0) {
      this.clearAllElapsedMs = Math.max(0, this.clearAllElapsedMs - dtMs * 2);
      this.clearAll = { active: false, progress: 0, center: this.clearAll.center };
      for (const s of this.strings) {
        s.deleteProgress = Math.max(0, s.deleteProgress - decayRate);
        if (s.deleteProgress === 0) s.deletePoint = null;
      }
      return;
    }

    const fists = hands.filter((h) => h.isFist);

    if (fists.length >= 2 && nowMs >= this.clearAllCooldownUntil) {
      this.clearAllElapsedMs += dtMs;
      const progress = Math.min(this.clearAllElapsedMs / CLEAR_ALL_HOLD_MS, 1);
      const center = midpoint(fists[0].palmCenter, fists[1].palmCenter);
      this.clearAll = { active: true, progress, center };

      for (const s of this.strings) {
        s.deleteProgress = Math.max(0, s.deleteProgress - decayRate);
        if (s.deleteProgress === 0) s.deletePoint = null;
      }

      if (progress >= 1) {
        for (const s of this.strings) {
          this.spawnSparksAlongString(s, 355, 14);
        }
        this.strings = [];
        this.lastPluckByHandString.clear();
        this.clearAllElapsedMs = 0;
        this.clearAll = { active: false, progress: 0, center };
        this.clearAllCooldownUntil = nowMs + CLEAR_ALL_COOLDOWN_MS;
      }
      return;
    }

    this.clearAllElapsedMs = Math.max(0, this.clearAllElapsedMs - dtMs * 2);
    this.clearAll = { active: false, progress: 0, center: this.clearAll.center };

    let targetString: AirString | null = null;
    let targetPoint: Point | null = null;

    if (fists.length === 1) {
      const palm = fists[0].palmCenter;
      let bestDist = FIST_STRING_HIT_RADIUS;
      for (const s of this.strings) {
        const closest = closestPointOnSegment(palm, s.p1, s.p2);
        if (closest.dist <= bestDist) {
          bestDist = closest.dist;
          targetString = s;
          targetPoint = closest.point;
        }
      }
    }

    for (let i = this.strings.length - 1; i >= 0; i--) {
      const s = this.strings[i];
      if (s === targetString && targetPoint) {
        s.deleteProgress = Math.min(1, s.deleteProgress + dtMs / SINGLE_DELETE_HOLD_MS);
        s.deletePoint = targetPoint;
        if (s.deleteProgress >= 1) {
          this.spawnSparksAlongString(s, 355, 16);
          this.strings.splice(i, 1);
        }
      } else {
        s.deleteProgress = Math.max(0, s.deleteProgress - decayRate);
        if (s.deleteProgress === 0) s.deletePoint = null;
      }
    }
  }

  private checkStringPlucks(
    hands: TrackedHand[],
    targetStrings: AirString[],
    safeDt: number,
    nowMs: number,
    viewportWidth: number,
    scope: 'free' | 'game',
    onPluck: (event: PluckEvent) => void,
  ): void {
    for (const hand of hands) {
      if (!hand.isIndexExtended) continue;
      if ((this.consecutiveFrames.get(hand.id) ?? 0) < 2) continue;

      const prev = this.prevIndexTips.get(hand.id);
      if (!prev) continue;

      const moveDist = dist(prev, hand.indexTip);
      if (moveDist < MIN_MOVE_DIST || moveDist > MAX_MOVE_DIST) continue;

      const speedPxPerSec = moveDist / safeDt;
      if (speedPxPerSec < MIN_PLUCK_SPEED) continue;

      const mx = hand.indexTip.x - prev.x;
      const my = hand.indexTip.y - prev.y;

      for (const s of targetStrings) {
        const key = `${scope}:${hand.id}:${s.id}`;
        const lastTime = this.lastPluckByHandString.get(key) ?? 0;
        if (nowMs - lastTime < PLUCK_COOLDOWN_MS) continue;

        const hit = segmentsIntersect(prev, hand.indexTip, s.p1, s.p2);
        if (!hit.hit) continue;

        const velocity = Math.min(Math.max(speedPxPerSec / 1450, 0.28), 1.0);
        const sx = s.p2.x - s.p1.x;
        const sy = s.p2.y - s.p1.y;
        const cross = sx * my - sy * mx;
        const sign = cross >= 0 ? 1 : -1;

        s.vibration = {
          amplitude: Math.min(s.vibration.amplitude * 0.35 + velocity * 34, 42),
          phase: 0,
          pluckPos: Math.min(Math.max(hit.t, 0.06), 0.94),
          sign,
          glow: 1.0,
        };

        this.lastPluckByHandString.set(key, nowMs);
        this.spawnSparks(hit.point, s.note.hue, Math.round(10 + velocity * 6), velocity);
        this.spawnRipple(hit.point, s.note.hue, 38 + velocity * 46);

        const pan = ((hit.point.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.75;
        onPluck({
          stringId: s.id,
          point: hit.point,
          freq: s.note.freq,
          velocity,
          pluckPos: Math.min(Math.max(hit.t, 0.05), 0.95),
          pan,
          noteName: s.note.noteName,
          hue: s.note.hue,
        });
      }
    }
  }

  private updateVibrationsAndEffects(safeDt: number): void {
    for (const s of this.strings) {
      const vib = s.vibration;
      vib.amplitude *= Math.exp(-3.0 * safeDt);
      vib.phase += safeDt * 48;
      vib.glow *= Math.exp(-4.0 * safeDt);
      if (vib.amplitude < 0.08) vib.amplitude = 0;
      if (vib.glow < 0.01) vib.glow = 0;
    }

    this.updateEffectsOnly(safeDt);
  }

  private updateEffectsOnly(safeDt: number): void {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.life += safeDt;
      if (p.life >= p.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.vx *= Math.exp(-3.2 * safeDt);
      p.vy = p.vy * Math.exp(-3.2 * safeDt) + 120 * safeDt;
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life += safeDt;
      if (r.life >= r.maxLife) {
        this.ripples.splice(i, 1);
        continue;
      }
      const t = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      r.radius = 6 + eased * r.maxRadius;
    }
  }

  private spawnRipple(origin: Point, hue: number, maxRadius: number): void {
    if (this.ripples.length >= MAX_RIPPLES) {
      this.ripples.shift();
    }
    this.ripples.push({
      x: origin.x,
      y: origin.y,
      radius: 6,
      maxRadius,
      life: 0,
      maxLife: 0.42,
      hue,
    });
  }

  private spawnSparksAlongString(s: AirString, hue: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(count - 1, 1);
      this.spawnSparks(lerpPoint(s.p1, s.p2, t), hue, 1, 0.65);
    }
  }

  private spawnSparks(origin: Point, hue: number, count: number, intensity: number): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) {
        this.sparks.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const speed = (90 + Math.random() * 210) * (0.65 + intensity * 0.55);
      this.sparks.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.32,
        size: 1.8 + Math.random() * 2.8,
        hue: hue + (Math.random() * 24 - 12),
      });
    }
  }
}
