import type { CoverRect, Point } from '../types';

const GRID_W = 160;
const GRID_H = 90;
const PIXEL_DIFF_THRESHOLD = 45;

export class MotionTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private prevRgb: Uint8Array | null = null;
  private motionMask = new Uint8Array(GRID_W * GRID_H);
  private hasMotion = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = GRID_W;
    this.canvas.height = GRID_H;
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('Could not initialize offscreen motion tracking canvas');
    }
    this.ctx = context;
  }

  public reset(): void {
    this.prevRgb = null;
    this.motionMask.fill(0);
    this.hasMotion = false;
  }

  public update(
    video: HTMLVideoElement,
    coverRect: CoverRect,
    canvasWidth: number,
    canvasHeight: number,
  ): boolean {
    if (video.readyState < 2 || canvasWidth <= 0 || canvasHeight <= 0) {
      return false;
    }

    const scaleX = GRID_W / canvasWidth;
    const scaleY = GRID_H / canvasHeight;

    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, GRID_W, GRID_H);

    // Draw mirrored video using the exact same coverRect mapping as the main renderer
    this.ctx.save();
    this.ctx.translate(GRID_W, 0);
    this.ctx.scale(-1, 1);
    const mirroredX = canvasWidth - coverRect.offsetX - coverRect.drawWidth;
    this.ctx.drawImage(
      video,
      mirroredX * scaleX,
      coverRect.offsetY * scaleY,
      coverRect.drawWidth * scaleX,
      coverRect.drawHeight * scaleY,
    );
    this.ctx.restore();

    const frame = this.ctx.getImageData(0, 0, GRID_W, GRID_H).data;
    const pixelCount = GRID_W * GRID_H;

    if (!this.prevRgb) {
      this.prevRgb = new Uint8Array(pixelCount * 3);
      for (let i = 0; i < pixelCount; i++) {
        const j = i * 4;
        const k = i * 3;
        this.prevRgb[k] = frame[j];
        this.prevRgb[k + 1] = frame[j + 1];
        this.prevRgb[k + 2] = frame[j + 2];
      }
      this.motionMask.fill(0);
      this.hasMotion = false;
      return false;
    }

    for (let i = 0; i < pixelCount; i++) {
      const j = i * 4;
      const k = i * 3;
      const r = frame[j];
      const g = frame[j + 1];
      const b = frame[j + 2];

      const diff =
        Math.abs(r - this.prevRgb[k]) +
        Math.abs(g - this.prevRgb[k + 1]) +
        Math.abs(b - this.prevRgb[k + 2]);

      this.motionMask[i] = diff > PIXEL_DIFF_THRESHOLD ? 1 : 0;

      this.prevRgb[k] = r;
      this.prevRgb[k + 1] = g;
      this.prevRgb[k + 2] = b;
    }

    this.hasMotion = true;
    return true;
  }

  public sampleCircle(
    cx: number,
    cy: number,
    radius: number,
    canvasWidth: number,
    canvasHeight: number,
  ): number {
    if (!this.hasMotion || canvasWidth <= 0 || canvasHeight <= 0) {
      return 0;
    }

    const scaleX = GRID_W / canvasWidth;
    const scaleY = GRID_H / canvasHeight;
    const gx = cx * scaleX;
    const gy = cy * scaleY;
    const rx = Math.max(1, radius * scaleX);
    const ry = Math.max(1, radius * scaleY);

    const minX = Math.max(0, Math.floor(gx - rx));
    const maxX = Math.min(GRID_W - 1, Math.ceil(gx + rx));
    const minY = Math.max(0, Math.floor(gy - ry));
    const maxY = Math.min(GRID_H - 1, Math.ceil(gy + ry));

    let total = 0;
    let moving = 0;
    const invRx2 = 1 / (rx * rx);
    const invRy2 = 1 / (ry * ry);

    for (let y = minY; y <= maxY; y++) {
      const dy = y - gy;
      const dy2 = dy * dy * invRy2;
      const rowOffset = y * GRID_W;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - gx;
        if (dx * dx * invRx2 + dy2 > 1) continue;
        total += 1;
        if (this.motionMask[rowOffset + x] === 1) {
          moving += 1;
        }
      }
    }

    return total > 0 ? moving / total : 0;
  }

  public sampleSegment(
    p1: Point,
    p2: Point,
    bandRadius: number,
    canvasWidth: number,
    canvasHeight: number,
  ): { energy: number; point: Point; t: number } {
    const samples = 14;
    let bestEnergy = 0;
    let bestT = 0.5;
    let bestPoint: Point = {
      x: (p1.x + p2.x) * 0.5,
      y: (p1.y + p2.y) * 0.5,
    };

    for (let i = 0; i < samples; i++) {
      const t = (i + 0.5) / samples;
      const x = p1.x + (p2.x - p1.x) * t;
      const y = p1.y + (p2.y - p1.y) * t;
      const energy = this.sampleCircle(x, y, bandRadius, canvasWidth, canvasHeight);
      if (energy > bestEnergy) {
        bestEnergy = energy;
        bestT = t;
        bestPoint = { x, y };
      }
    }

    return { energy: bestEnergy, point: bestPoint, t: bestT };
  }
}
