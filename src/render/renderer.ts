import type {
  AirString,
  ClearAllState,
  CoverRect,
  CreationPreview,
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

function lerpHue(from: number, to: number, t: number): number {
  let delta = ((to - from + 540) % 360) - 180;
  return (from + delta * t + 360) % 360;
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

function drawNotePill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  hue: number,
): void {
  ctx.save();
  ctx.font = '700 13px Inter, system-ui, sans-serif';
  const metrics = ctx.measureText(label);
  const padX = 10;
  const width = metrics.width + padX * 2;
  const height = 24;
  const rx = x - width * 0.5;
  const ry = y - height * 0.5;

  ctx.beginPath();
  ctx.roundRect(rx, ry, width, height, height * 0.5);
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

function drawProgressRing(
  ctx: CanvasRenderingContext2D,
  point: Point,
  radius: number,
  progress: number,
  color: string,
  lineWidth = 4,
): void {
  const clamped = Math.min(Math.max(progress, 0), 1);
  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 14, 24, 0.45)';
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  if (clamped > 0) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, -Math.PI * 0.5, -Math.PI * 0.5 + clamped * Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = lineWidth;
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPreview(ctx: CanvasRenderingContext2D, preview: CreationPreview, nowMs: number): void {
  const pulse = (Math.sin(nowMs * 0.012) + 1) * 0.5;

  if (preview.phase === 'arming') {
    const r = 24 + pulse * 5;
    drawProgressRing(ctx, preview.midpoint, r, preview.armProgress, '#5eead4', 3.5);
    ctx.save();
    ctx.beginPath();
    ctx.arc(preview.midpoint.x, preview.midpoint.y, 5 + preview.armProgress * 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ccfbf1';
    ctx.shadowColor = '#5eead4';
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.restore();
    return;
  }

  if (preview.phase === 'armed') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(preview.midpoint.x, preview.midpoint.y, 30 + pulse * 10, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(94, 234, 212, ${0.42 + pulse * 0.3})`;
    ctx.lineWidth = 2;
    ctx.shadowColor = '#5eead4';
    ctx.shadowBlur = 18;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(preview.midpoint.x, preview.midpoint.y, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(204, 251, 241, 0.95)';
    ctx.shadowColor = '#5eead4';
    ctx.shadowBlur = 24;
    ctx.fill();
    ctx.restore();

    drawAnchor(ctx, preview.p1, 174, 7, pulse * 0.5);
    drawAnchor(ctx, preview.p2, 174, 7, pulse * 0.5);
    return;
  }

  // stretching phase
  const { p1, p2, note, length } = preview;
  const isLongEnough = length >= 140 && note !== null;
  const hue = isLongEnough ? note.hue : 210;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.setLineDash([10, 8]);
  ctx.lineDashOffset = -(nowMs * 0.045);
  ctx.strokeStyle = isLongEnough
    ? `hsla(${hue}, 95%, 72%, 0.88)`
    : 'rgba(226, 232, 240, 0.45)';
  ctx.lineWidth = isLongEnough ? 3.2 : 2;
  ctx.shadowColor = `hsl(${hue}, 95%, 62%)`;
  ctx.shadowBlur = isLongEnough ? 18 : 0;
  ctx.stroke();
  ctx.restore();

  drawAnchor(ctx, p1, hue, 8, pulse);
  drawAnchor(ctx, p2, hue, 8, pulse);

  if (isLongEnough && note) {
    const midX = (p1.x + p2.x) * 0.5;
    const midY = (p1.y + p2.y) * 0.5 - 26;
    drawNotePill(ctx, midX, midY, note.noteName, hue);
  }
}

function drawActiveString(ctx: CanvasRenderingContext2D, active: AirString, nowMs: number): void {
  const { p1, p2, note, vibration, deleteProgress, deletePoint } = active;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.max(Math.hypot(dx, dy), 1);
  const nx = -dy / len;
  const ny = dx / len;

  const hue = deleteProgress > 0 ? lerpHue(note.hue, 355, Math.min(deleteProgress * 1.2, 1)) : note.hue;
  const tremor = deleteProgress > 0 ? Math.sin(nowMs * 0.065) * 4.5 * deleteProgress : 0;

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
    const env = Math.sin(Math.PI * t);
    const displacement = vibration.sign * vibration.amplitude * (harmonic1 + harmonic2) + tremor * env;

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

  const glowBoost = Math.max(vibration.glow, deleteProgress * 0.75);

  // Wide outer aura
  tracePath();
  ctx.strokeStyle = `hsla(${hue}, 95%, 64%, ${0.24 + glowBoost * 0.34})`;
  ctx.lineWidth = 10 + glowBoost * 12;
  ctx.shadowColor = `hsl(${hue}, 95%, 60%)`;
  ctx.shadowBlur = 24 + glowBoost * 24;
  ctx.stroke();

  // Saturated body
  tracePath();
  ctx.strokeStyle = `hsla(${hue}, 95%, 72%, 0.92)`;
  ctx.lineWidth = 3.6 + glowBoost * 1.8;
  ctx.shadowBlur = 12;
  ctx.stroke();

  // Luminous white core
  tracePath();
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 + glowBoost * 0.15})`;
  ctx.lineWidth = 1.6;
  ctx.shadowBlur = 0;
  ctx.stroke();
  ctx.restore();

  drawAnchor(ctx, p1, hue, 7, glowBoost * 0.8);
  drawAnchor(ctx, p2, hue, 7, glowBoost * 0.8);

  const midX = (p1.x + p2.x) * 0.5 + nx * -28;
  const midY = (p1.y + p2.y) * 0.5 + ny * -28;
  drawNotePill(ctx, midX, midY, note.noteName, hue);

  if (deleteProgress > 0.02) {
    const ringPoint = deletePoint ?? { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
    drawProgressRing(ctx, ringPoint, 28, deleteProgress, '#fb7185', 4);
  }
}

function drawClearAllOverlay(ctx: CanvasRenderingContext2D, clearAll: ClearAllState): void {
  if (!clearAll.active) return;

  drawProgressRing(ctx, clearAll.center, 50, clearAll.progress, '#fb7185', 6);
  ctx.save();
  ctx.font = '700 13px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe4e6';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 8;
  ctx.fillText('Удалить все', clearAll.center.x, clearAll.center.y + 68);
  ctx.restore();
}

function drawHands(ctx: CanvasRenderingContext2D, hands: TrackedHand[], hasStrings: boolean): void {
  for (const hand of hands) {
    ctx.save();
    if (hand.isFist) {
      ctx.beginPath();
      ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 18, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 113, 133, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#fb7185';
      ctx.shadowColor = '#fb7185';
      ctx.shadowBlur = 14;
      ctx.stroke();
    } else if (hand.isPinching) {
      ctx.beginPath();
      ctx.arc(hand.pinchPoint.x, hand.pinchPoint.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#5eead4';
      ctx.shadowColor = '#5eead4';
      ctx.shadowBlur = 14;
      ctx.stroke();
    } else if (hand.isIndexExtended) {
      const ringRadius = hasStrings ? 10 : 7;
      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, ringRadius, 0, Math.PI * 2);
      ctx.fillStyle = hasStrings ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.lineWidth = hasStrings ? 2.2 : 1.5;
      ctx.strokeStyle = hasStrings ? 'rgba(255, 255, 255, 0.94)' : 'rgba(255, 255, 255, 0.6)';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = hasStrings ? 12 : 0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    } else {
      // Dim indicator so the user sees the finger isn't extended to pluck
      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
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
  preview: CreationPreview | null,
  strings: AirString[],
  clearAll: ClearAllState,
  sparks: SparkParticle[],
  nowMs: number,
): void {
  drawMirroredVideo(ctx, video, coverRect, canvasWidth, canvasHeight);
  drawVignette(ctx, canvasWidth, canvasHeight);

  for (const active of strings) {
    drawActiveString(ctx, active, nowMs);
  }
  if (preview) {
    drawPreview(ctx, preview, nowMs);
  }

  drawSparks(ctx, sparks);
  drawHands(ctx, hands, strings.length > 0);
  drawClearAllOverlay(ctx, clearAll);
}
