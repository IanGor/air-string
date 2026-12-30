import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { CoverRect, Point, TrackedHand } from '../types';

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const HAND_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const PINCH_ENTER_RATIO = 0.4;
const PINCH_EXIT_RATIO = 0.54;

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private pinchStates = new Map<string, boolean>();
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
      });
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_LANDMARKER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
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
      const indexTipRaw = rawLandmarks[8];
      const middleMcp = rawLandmarks[9];

      const handScale = Math.max(dist(wrist, middleMcp), 1e-4);
      const pinchRatio = dist(thumbTipRaw, indexTipRaw) / handScale;

      const wasPinching = this.pinchStates.get(id) ?? false;
      const isPinching = wasPinching
        ? pinchRatio <= PINCH_EXIT_RATIO
        : pinchRatio < PINCH_ENTER_RATIO;
      this.pinchStates.set(id, isPinching);

      const thumbTip = landmarks[4];
      const indexTip = landmarks[8];
      const pinchPoint: Point = {
        x: (thumbTip.x + indexTip.x) * 0.5,
        y: (thumbTip.y + indexTip.y) * 0.5,
      };

      hands.push({
        id,
        handedness: rawHandedness,
        indexTip,
        thumbTip,
        pinchPoint,
        isPinching,
        landmarks,
      });
    }

    for (const id of Array.from(this.pinchStates.keys())) {
      if (!activeIds.has(id)) {
        this.pinchStates.delete(id);
      }
    }

    return hands;
  }

  public close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.pinchStates.clear();
  }
}
