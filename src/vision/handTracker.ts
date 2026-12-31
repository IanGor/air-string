import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { CoverRect, Point, TrackedHand } from '../types';

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const HAND_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const PINCH_ENTER_RATIO = 0.36;
const PINCH_EXIT_RATIO = 0.5;
const EMA_ALPHA = 0.58;

const FINGER_JOINTS: ReadonlyArray<readonly [tip: number, pip: number]> = [
  [8, 6],
  [12, 10],
  [16, 14],
  [20, 18],
];

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function ema(prev: Point | undefined, next: Point, alpha: number): Point {
  if (!prev) return { ...next };
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

interface SmoothedPoints {
  indexTip: Point;
  middleTip: Point;
  pinchPoint: Point;
  palmCenter: Point;
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private pinchStates = new Map<string, boolean>();
  private fistStates = new Map<string, boolean>();
  private smoothedPoints = new Map<string, SmoothedPoints>();
  private lastTimestampMs = -1;

  public async init(): Promise<void> {
    if (this.landmarker) return;

    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.25,
        minHandPresenceConfidence: 0.25,
        minTrackingConfidence: 0.25,
      });
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.25,
        minHandPresenceConfidence: 0.25,
        minTrackingConfidence: 0.25,
      });
    }
  }

  public detect(
    video: HTMLVideoElement,
    timestampMs: number,
    coverRect: CoverRect,
  ): TrackedHand[] {
    if (!this.landmarker || video.readyState < 2) {
      return [];
    }

    const safeTimestamp = timestampMs > this.lastTimestampMs ? timestampMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = safeTimestamp;

    const result = this.landmarker.detectForVideo(video, safeTimestamp);
    const hands: TrackedHand[] = [];
    const handednessCounts = new Map<string, number>();
    const activeIds = new Set<string>();

    for (let i = 0; i < result.landmarks.length; i++) {
      const rawLandmarks = result.landmarks[i];
      const rawHandedness = result.handedness[i]?.[0]?.categoryName ?? `Hand${i}`;
      const count = handednessCounts.get(rawHandedness) ?? 0;
      handednessCounts.set(rawHandedness, count + 1);
      const id = count === 0 ? rawHandedness : `${rawHandedness}-${count}`;
      activeIds.add(id);

      const landmarks: Point[] = rawLandmarks.map((lm) => ({
        x: (1 - lm.x) * coverRect.drawWidth + coverRect.offsetX,
        y: lm.y * coverRect.drawHeight + coverRect.offsetY,
      }));

      const wrist = rawLandmarks[0];
      const thumbTipRaw = rawLandmarks[4];
      const indexMcpRaw = rawLandmarks[5];
      const indexPipRaw = rawLandmarks[6];
      const indexTipRaw = rawLandmarks[8];
      const middleMcp = rawLandmarks[9];

      const handScale = Math.max(dist(wrist, middleMcp), 1e-4);

      // Fist detection with hysteresis on raw normalized landmarks
      let curledCount = 0;
      for (const [tipIdx, pipIdx] of FINGER_JOINTS) {
        if (dist(rawLandmarks[tipIdx], wrist) < dist(rawLandmarks[pipIdx], wrist) * 1.08) {
          curledCount += 1;
        }
      }
      const wasFist = this.fistStates.get(id) ?? false;
      const isFist = wasFist ? curledCount >= 3 : curledCount === 4;
      this.fistStates.set(id, isFist);

      // Pinch detection with hysteresis; suppressed when hand is a fist
      const pinchRatio = dist(thumbTipRaw, indexTipRaw) / handScale;
      const wasPinching = this.pinchStates.get(id) ?? false;
      let isPinching = wasPinching
        ? pinchRatio <= PINCH_EXIT_RATIO
        : pinchRatio < PINCH_ENTER_RATIO;
      if (isFist) {
        isPinching = false;
      }
      this.pinchStates.set(id, isPinching);

      // Index fingertip must be reasonably extended to pluck strings in free mode
      const isIndexExtended =
        !isPinching &&
        !isFist &&
        dist(indexTipRaw, wrist) > dist(indexPipRaw, wrist) * 1.07 &&
        dist(indexTipRaw, indexMcpRaw) > handScale * 0.45;

      const thumbTip = landmarks[4];
      const rawIndexTip = landmarks[8];
      const rawMiddleTip = landmarks[12];
      const rawPinchPoint: Point = {
        x: (thumbTip.x + rawIndexTip.x) * 0.5,
        y: (thumbTip.y + rawIndexTip.y) * 0.5,
      };
      const rawPalmCenter: Point = {
        x: (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[17].x) * 0.25,
        y: (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[17].y) * 0.25,
      };

      const prevSmooth = this.smoothedPoints.get(id);
      const smoothed: SmoothedPoints = {
        indexTip: ema(prevSmooth?.indexTip, rawIndexTip, EMA_ALPHA),
        middleTip: ema(prevSmooth?.middleTip, rawMiddleTip, EMA_ALPHA),
        pinchPoint: ema(prevSmooth?.pinchPoint, rawPinchPoint, EMA_ALPHA),
        palmCenter: ema(prevSmooth?.palmCenter, rawPalmCenter, EMA_ALPHA),
      };
      this.smoothedPoints.set(id, smoothed);

      hands.push({
        id,
        handedness: rawHandedness,
        indexTip: smoothed.indexTip,
        middleTip: smoothed.middleTip,
        thumbTip,
        pinchPoint: smoothed.pinchPoint,
        palmCenter: smoothed.palmCenter,
        isPinching,
        isFist,
        isIndexExtended,
        landmarks,
      });
    }

    for (const id of Array.from(this.pinchStates.keys())) {
      if (!activeIds.has(id)) {
        this.pinchStates.delete(id);
        this.fistStates.delete(id);
        this.smoothedPoints.delete(id);
      }
    }

    return hands;
  }

  public close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.pinchStates.clear();
    this.fistStates.clear();
    this.smoothedPoints.clear();
  }
}
