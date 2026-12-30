import type {
  AirString,
  CoverRect,
  DraftString,
  Point,
  SparkParticle,
  TrackedHand,
} from '../types';

export function computeCoverRect(
  videoWidth: number,
  videoHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): CoverRect {
  if (!videoWidth || !videoHeight) {
    return { drawWidth: canvasWidth, drawHeight: canvasHeight, offsetX: 0, offsetY: 0 };
  }

  const videoAspect = videoWidth / videoHeight;
  const canvasAspect = canvasWidth / Math.max(canvasHeight, 1);

  if (videoAspect > canvasAspect) {
    const drawHeight = canvasHeight;
    const drawWidth = canvasHeight * videoAspect;
    return {
      drawWidth,
      drawHeight,
      offsetX: (canvasWidth - drawWidth) * 0.5,
      offsetY: 0,
    };
  }

  const drawWidth = canvasWidth;
  const drawHeight = canvasWidth / videoAspect;
  return {
    drawWidth,
    drawHeight,
    offsetX: 0,
    offsetY: (canvasHeight - drawHeight) * 0.5,
  };
}

function drawMirroredVideo(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  coverRect: CoverRect,
  canvasWidth: number,
  canvasHeight: number,
): void {
  ctx.fillStyle = '#07090f';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (video.readyState < 2) return;

  ctx.save();
  ctx.translate(canvasWidth, 0);
  ctx.scale(-1, 1);
  // Mirroring across the canvas center maps offsetX -> canvasWidth - offsetX - drawWidth
  const mirroredX = canvasWidth - coverRect.offsetX - coverRect.drawWidth;
  ctx.drawImage(video, mirroredX, coverRect.offsetY, coverRect.drawWidth, coverRect.drawHeight);
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const radius = Math.hypot(width, height) * 0.58;
  const gradient = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    radius * 0.42,
    width * 0.5,
    height * 0.5,
    radius,
  );
  gradient.addColorStop(0, 'rgba(6, 9, 16, 0)');
  gradient.addColorStop(1, 'rgba(6, 9, 16, 0.46)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function drawNotePill(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, hue: number): void {
  ctx.save();
  ctx.font = '700 13px Inter, system-ui, sans-serif';
  const metrics = ctx.measureText(label);
  const padX = 10;
  const width = metrics.width + padX * 2;
  const height = 24;
  const rx = x - width * 0.5;
  const ry = y - height * 0.5;
  const radius = height * 0.5;

  ctx.beginPath();
  ctx.roundRect(rx, ry, width, height, radius);
  ctx.fillStyle = 'rgba(10, 14, 24, 0.78)';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = `hsla(${hue}, 90%, 70%, 0.85)`;
  ctx.stroke();

  ctx.fillStyle = `hsl(${hue}, 95%, 86%)`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 0.5);
  ctx.restore();
}

function drawAnchor(
  ctx: CanvasRenderingContext2D,
  point: Point,
  hue: number,
  radius: number,
  pulse = 0,
): void {
  ctx.save();
  if (pulse > 0) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 6 + pulse * 8, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${hue}, 95%, 72%, ${0.28 + pulse * 0.35})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 14, 24, 0.55)';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = `hsl(${hue}, 95%, 74%)`;
  ctx.shadowColor = `hsl(${hue}, 95%, 65%)`;
  ctx.shadowBlur = 14;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(point.x, point.y, 2.8, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawDraftString(ctx: CanvasRenderingContext2D, draft: DraftString, nowMs: number): void {
  const { p1, p2, note, length } = draft;
  const isLongEnough = length >= 90;
  const hue = isLongEnough ? note.hue : 210;
  const pulse = (Math.sin(nowMs * 0.01) + 1) * 0.5;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.setLineDash([10, 8]);
  ctx.lineDashOffset = -(nowMs * 0.04);
  ctx.strokeStyle = isLongEnough
    ? `hsla(${hue}, 95%, 72%, 0.85)`
    : 'rgba(226, 232, 240, 0.45)';
  ctx.lineWidth = isLongEnough ? 3.2 : 2;
  ctx.shadowColor = `hsl(${hue}, 95%, 62%)`;
  ctx.shadowBlur = isLongEnough ? 18 : 0;
  ctx.stroke();
  ctx.restore();

  drawAnchor(ctx, p1, hue, 8, pulse);
  drawAnchor(ctx, p2, hue, 8, pulse);

  if (isLongEnough) {
    const midX = (p1.x + p2.x) * 0.5;
    const midY = (p1.y + p2.y) * 0.5 - 26;
    drawNotePill(ctx, midX, midY, note.noteName, hue);
  }
}

function drawActiveString(ctx: CanvasRenderingContext2D, active: AirString): void {
  const { p1, p2, note, vibration } = active;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.max(Math.hypot(dx, dy), 1);
  const nx = -dy / len;
  const ny = dx / len;

  const segments = 48;
  const points: Point[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const baseX = p1.x + dx * t;
    const baseY = p1.y + dy * t;

    const harmonic1 = Math.sin(Math.PI * t) * Math.cos(vibration.phase);
    const harmonic2 =
      0.24 *
      Math.sin(2 * Math.PI * t) *
      Math.sin(Math.PI * vibration.pluckPos) *
      Math.cos(vibration.phase * 2.0);
    const displacement = vibration.sign * vibration.amplitude * (harmonic1 + harmonic2);

    points.push({
      x: baseX + nx * displacement,
      y: baseY + ny * displacement,
    });
  }

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Wide outer aura
  tracePath();
  ctx.strokeStyle = `hsla(${note.hue}, 95%, 64%, ${0.24 + vibration.glow * 0.34})`;
  ctx.lineWidth = 10 + vibration.glow * 12;
  ctx.shadowColor = `hsl(${note.hue}, 95%, 60%)`;
  ctx.shadowBlur = 24 + vibration.glow * 24;
  ctx.stroke();

  // Saturated body
  tracePath();
  ctx.strokeStyle = `hsla(${note.hue}, 95%, 72%, 0.92)`;
  ctx.lineWidth = 3.6 + vibration.glow * 1.8;
  ctx.shadowBlur = 12;
  ctx.stroke();

  // Luminous white core
  tracePath();
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 + vibration.glow * 0.15})`;
  ctx.lineWidth = 1.6;
  ctx.shadowBlur = 0;
  ctx.stroke();
  ctx.restore();

  drawAnchor(ctx, p1, note.hue, 7, vibration.glow * 0.8);
  drawAnchor(ctx, p2, note.hue, 7, vibration.glow * 0.8);

  // Midpoint note badge slightly offset away from the string
  const midX = (p1.x + p2.x) * 0.5 + nx * -28;
  const midY = (p1.y + p2.y) * 0.5 + ny * -28;
  drawNotePill(ctx, midX, midY, note.noteName, note.hue);
}

function drawHands(ctx: CanvasRenderingContext2D, hands: TrackedHand[], hasActiveString: boolean): void {
  for (const hand of hands) {
    ctx.save();
    if (hand.isPinching) {
      // Pinch anchor ring
      ctx.beginPath();
      ctx.arc(hand.pinchPoint.x, hand.pinchPoint.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#5eead4';
      ctx.shadowColor = '#5eead4';
      ctx.shadowBlur = 14;
      ctx.stroke();
    } else {
      // Index fingertip indicator used to pluck the string
      const ringRadius = hasActiveString ? 10 : 7;
      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, ringRadius, 0, Math.PI * 2);
      ctx.fillStyle = hasActiveString ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.lineWidth = hasActiveString ? 2 : 1.4;
      ctx.strokeStyle = hasActiveString ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.55)';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = hasActiveString ? 10 : 0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawSparks(ctx: CanvasRenderingContext2D, sparks: SparkParticle[]): void {
  if (sparks.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of sparks) {
    const alpha = Math.max(1 - p.life / p.maxLife, 0);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${p.hue}, 100%, 82%, ${alpha * 0.9})`;
    ctx.fill();
  }
  ctx.restore();
}

export function render(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  coverRect: CoverRect,
  canvasWidth: number,
  canvasHeight: number,
  hands: TrackedHand[],
  draft: DraftString | null,
  active: AirString | null,
  sparks: SparkParticle[],
  nowMs: number,
): void {
  drawMirroredVideo(ctx, video, coverRect, canvasWidth, canvasHeight);
  drawVignette(ctx, canvasWidth, canvasHeight);

  if (active) {
    drawActiveString(ctx, active);
  }
  if (draft) {
    drawDraftString(ctx, draft, nowMs);
  }

  drawSparks(ctx, sparks);
  drawHands(ctx, hands, active !== null);
}
