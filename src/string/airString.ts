import { mapLengthToNote } from '../music/scale';
import type {
  AirString,
  AppState,
  DraftString,
  PluckEvent,
  Point,
  SparkParticle,
  TrackedHand,
} from '../types';

const MIN_STRING_LENGTH = 90;
const PLUCK_COOLDOWN_MS = 140;
const CREATION_GRACE_MS = 320;
const MAX_SPARKS = 80;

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
  const u = (qpx * sy - qpy * sx) / denom; // along finger segment a1 -> a2
  const t = (qpx * ry - qpy * rx) / denom; // along string segment b1 -> b2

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

export class StringController {
  public draft: DraftString | null = null;
  public active: AirString | null = null;
  public sparks: SparkParticle[] = [];

  private prevIndexTips = new Map<string, Point>();
  private lastPluckByHand = new Map<string, number>();
  private graceUntil = 0;

  public getState(): AppState {
    if (this.draft) return 'stretching';
    if (this.active) return 'ready';
    return 'idle';
  }

  public clear(): void {
    this.draft = null;
    this.active = null;
    this.sparks = [];
    this.lastPluckByHand.clear();
  }

  public update(
    hands: TrackedHand[],
    dt: number,
    nowMs: number,
    viewportWidth: number,
    onPluck: (event: PluckEvent) => void,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const pinchingHands = hands.filter((hand) => hand.isPinching);

    if (pinchingHands.length >= 2) {
      const h1 = pinchingHands[0];
      const h2 = pinchingHands[1];
      const p1 = h1.pinchPoint.x <= h2.pinchPoint.x ? h1.pinchPoint : h2.pinchPoint;
      const p2 = h1.pinchPoint.x <= h2.pinchPoint.x ? h2.pinchPoint : h1.pinchPoint;
      const length = dist(p1, p2);
      const note = mapLengthToNote(length, viewportWidth);
      this.draft = {
        p1: { ...p1 },
        p2: { ...p2 },
        length,
        note,
      };
    } else if (this.draft) {
      if (this.draft.length >= MIN_STRING_LENGTH) {
        const mid = midpoint(this.draft.p1, this.draft.p2);
        const pan = ((mid.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.7;

        this.active = {
          p1: { ...this.draft.p1 },
          p2: { ...this.draft.p2 },
          length: this.draft.length,
          note: this.draft.note,
          vibration: {
            amplitude: 16,
            phase: 0,
            pluckPos: 0.5,
            sign: 1,
            glow: 0.85,
          },
          createdAt: nowMs,
        };
        this.graceUntil = nowMs + CREATION_GRACE_MS;
        this.spawnSparks(mid, this.draft.note.hue, 12, 0.7);
        onPluck({
          freq: this.draft.note.freq,
          velocity: 0.35,
          pluckPos: 0.5,
          pan,
        });
      }
      this.draft = null;
    }

    // Check index fingertip crossings against active string
    if (this.active && !this.draft && nowMs >= this.graceUntil) {
      const sx = this.active.p2.x - this.active.p1.x;
      const sy = this.active.p2.y - this.active.p1.y;

      for (const hand of hands) {
        if (hand.isPinching) continue;
        const prev = this.prevIndexTips.get(hand.id);
        if (!prev) continue;

        const lastTime = this.lastPluckByHand.get(hand.id) ?? 0;
        if (nowMs - lastTime < PLUCK_COOLDOWN_MS) continue;

        const hit = segmentsIntersect(prev, hand.indexTip, this.active.p1, this.active.p2);
        if (!hit.hit) continue;

        const speedPxPerSec = dist(prev, hand.indexTip) / safeDt;
        const velocity = Math.min(Math.max(speedPxPerSec / 1450, 0.28), 1.0);

        // Determine bend direction from cross product of string vector and finger motion
        const mx = hand.indexTip.x - prev.x;
        const my = hand.indexTip.y - prev.y;
        const cross = sx * my - sy * mx;
        const sign = cross >= 0 ? 1 : -1;

        this.active.vibration = {
          amplitude: Math.min(this.active.vibration.amplitude * 0.35 + velocity * 34, 42),
          phase: 0,
          pluckPos: Math.min(Math.max(hit.t, 0.06), 0.94),
          sign,
          glow: 1.0,
        };

        this.lastPluckByHand.set(hand.id, nowMs);
        this.spawnSparks(hit.point, this.active.note.hue, Math.round(10 + velocity * 6), velocity);

        const pan = ((hit.point.x / Math.max(viewportWidth, 1)) * 2 - 1) * 0.75;
        onPluck({
          freq: this.active.note.freq,
          velocity,
          pluckPos: Math.min(Math.max(hit.t, 0.05), 0.95),
          pan,
        });
      }
    }

    // Update tracked index fingertips for next frame
    const seenIds = new Set<string>();
    for (const hand of hands) {
      seenIds.add(hand.id);
      this.prevIndexTips.set(hand.id, { ...hand.indexTip });
    }
    for (const id of Array.from(this.prevIndexTips.keys())) {
      if (!seenIds.has(id)) {
        this.prevIndexTips.delete(id);
      }
    }

    // Decay active string vibration
    if (this.active) {
      const vib = this.active.vibration;
      vib.amplitude *= Math.exp(-3.0 * safeDt);
      vib.phase += safeDt * 48;
      vib.glow *= Math.exp(-4.0 * safeDt);
      if (vib.amplitude < 0.08) {
        vib.amplitude = 0;
      }
      if (vib.glow < 0.01) {
        vib.glow = 0;
      }
    }

    // Advance spark particles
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
