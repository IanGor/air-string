import type { RhythmGame } from '../game/rhythmGame';
import type { SoloGuitar } from '../game/soloGuitar';
import type {
  AirString,
  ClearAllState,
  CoverRect,
  CreationPreview,
  Point,
  RippleEffect,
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
  const delta = ((to - from + 540) % 360) - 180;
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
  gradient.addColorStop(1, 'rgba(6, 9, 16, 0.5)');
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

function drawActiveString(
  ctx: CanvasRenderingContext2D,
  active: AirString,
  nowMs: number,
  showMidPill = true,
  dimmed = false,
): void {
  const { p1, p2, note, vibration, deleteProgress, deletePoint } = active;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.max(Math.hypot(dx, dy), 1);
  const nx = -dy / len;
  const ny = dx / len;

  const hue =
    deleteProgress > 0 ? lerpHue(note.hue, 355, Math.min(deleteProgress * 1.2, 1)) : note.hue;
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
    const displacement =
      vibration.sign * vibration.amplitude * (harmonic1 + harmonic2) + tremor * env;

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
  if (dimmed) {
    ctx.globalAlpha = 0.34;
  }

  const glowBoost = Math.max(vibration.glow, deleteProgress * 0.75);

  if (!dimmed) {
    tracePath();
    ctx.strokeStyle = `hsla(${hue}, 95%, 64%, ${0.24 + glowBoost * 0.34})`;
    ctx.lineWidth = 10 + glowBoost * 12;
    ctx.shadowColor = `hsl(${hue}, 95%, 60%)`;
    ctx.shadowBlur = 24 + glowBoost * 24;
    ctx.stroke();
  }

  tracePath();
  ctx.strokeStyle = `hsla(${hue}, 95%, 72%, 0.92)`;
  ctx.lineWidth = dimmed ? 2.4 : 3.6 + glowBoost * 1.8;
  ctx.shadowBlur = dimmed ? 0 : 12;
  ctx.stroke();

  if (!dimmed) {
    tracePath();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 + glowBoost * 0.15})`;
    ctx.lineWidth = 1.6;
    ctx.shadowBlur = 0;
    ctx.stroke();
  }
  ctx.restore();

  drawAnchor(ctx, p1, hue, dimmed ? 5 : 7, dimmed ? 0 : glowBoost * 0.8);
  drawAnchor(ctx, p2, hue, dimmed ? 5 : 7, dimmed ? 0 : glowBoost * 0.8);

  if (showMidPill) {
    const midX = (p1.x + p2.x) * 0.5 + nx * -28;
    const midY = (p1.y + p2.y) * 0.5 + ny * -28;
    drawNotePill(ctx, midX, midY, note.noteName, hue);
  }

  if (deleteProgress > 0.02) {
    const ringPoint = deletePoint ?? { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
    drawProgressRing(ctx, ringPoint, 28, deleteProgress, '#fb7185', 4);
  }
}

function drawSoloOverlay(ctx: CanvasRenderingContext2D, solo: SoloGuitar, nowMs: number): void {
  if (solo.strings.length === 0) return;

  const first = solo.strings[0];
  const last = solo.strings[solo.strings.length - 1];
  const topY = Math.min(first.p1.y, first.p2.y) - 24;
  const bottomY = Math.max(last.p1.y, last.p2.y) + 24;

  // Subtle vertical fret markers along the left side of the neck
  ctx.save();
  ctx.font = '700 11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let i = 0; i < solo.fretXs.length; i++) {
    const x = solo.fretXs[i];
    ctx.beginPath();
    ctx.moveTo(x, topY);
    ctx.lineTo(x, bottomY);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 7]);
    ctx.stroke();

    const labelX = i === 0 ? (first.p1.x + x) * 0.5 : (solo.fretXs[i - 1] + x) * 0.5;
    ctx.fillStyle =
      solo.selectedIndex !== null && solo.selectedFret === i
        ? '#5eead4'
        : 'rgba(255, 255, 255, 0.45)';
    ctx.fillText(solo.fretLabels[i], labelX, topY - 4);
  }
  ctx.restore();

  // Open-string labels on the far left
  for (let i = 0; i < solo.strings.length; i++) {
    const s = solo.strings[i];
    const isSelected = solo.selectedIndex === i;
    ctx.save();
    ctx.font = isSelected
      ? '800 13px Inter, system-ui, sans-serif'
      : '600 11.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isSelected ? `hsl(${s.note.hue}, 95%, 80%)` : 'rgba(255, 255, 255, 0.42)';
    ctx.fillText(s.note.noteName, s.p1.x - 14, s.p1.y);
    ctx.restore();
  }

  // Active fretting ring + note badge
  if (solo.frettingPoint && solo.selectedNote) {
    const pulse = (Math.sin(nowMs * 0.012) + 1) * 0.5;
    drawAnchor(ctx, solo.frettingPoint, solo.selectedNote.hue, 11, pulse * 0.7);
    drawNotePill(
      ctx,
      solo.frettingPoint.x,
      solo.frettingPoint.y - 30,
      solo.selectedNote.noteName,
      solo.selectedNote.hue,
    );
  }
}

function drawGameOverlay(
  ctx: CanvasRenderingContext2D,
  game: RhythmGame,
  canvasWidth: number,
  nowMs: number,
  kidsMode: boolean,
): void {
  const pulse = (Math.sin(nowMs * 0.008) + 1) * 0.5;

  // Subtle horizontal target rail across all 4 lanes
  const leftX = Math.max(24, game.getLaneX(0) - 56);
  const rightX = Math.min(canvasWidth - 24, game.getLaneX(3) + 56);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(leftX, game.hitY);
  ctx.lineTo(rightX, game.hitY);
  ctx.strokeStyle = kidsMode ? 'rgba(253, 224, 71, 0.28)' : 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = kidsMode ? 2.5 : 2;
  ctx.setLineDash([8, 10]);
  ctx.stroke();
  ctx.restore();

  // Target hit rings and bottom note pills per lane
  for (let i = 0; i < game.strings.length; i++) {
    const s = game.strings[i];
    const x = s.p1.x;
    const flash = game.laneFlash[i] ?? 0;
    const baseR = kidsMode ? 46 : 34;
    const r = baseR + flash * 10;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, game.hitY, r, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${s.note.hue}, 90%, 60%, ${(kidsMode ? 0.16 : 0.08) + flash * 0.34})`;
    ctx.fill();
    ctx.lineWidth = (kidsMode ? 3.4 : 2.6) + flash * 2.2;
    ctx.strokeStyle = `hsla(${s.note.hue}, 95%, 74%, ${(kidsMode ? 0.78 : 0.62) + flash * 0.22})`;
    ctx.shadowColor = `hsl(${s.note.hue}, 95%, 64%)`;
    ctx.shadowBlur = (kidsMode ? 20 : 14) + flash * 24;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, game.hitY, r + (kidsMode ? 9 : 6) + pulse * 5, 0, Math.PI * 2);
    ctx.strokeStyle = kidsMode
      ? `rgba(253, 224, 71, ${0.28 + flash * 0.35})`
      : `hsla(${s.note.hue}, 95%, 72%, ${0.14 + flash * 0.25})`;
    ctx.lineWidth = kidsMode ? 2.0 : 1.2;
    ctx.stroke();
    ctx.restore();

    drawNotePill(ctx, x, s.p2.y + 24, s.note.noteName, s.note.hue);
  }

  // Falling notes
  for (const note of game.notes) {
    if (note.status !== 'active') continue;
    const x = game.getLaneX(note.lane);
    const y = note.y;
    const nearHit = Math.abs(y - game.hitY) < 42;
    const orbRadius = nearHit ? 24 : 21;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, orbRadius + 8, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${note.hue}, 95%, 62%, ${nearHit ? 0.35 : 0.2})`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x, y, orbRadius, 0, Math.PI * 2);
    const grad = ctx.createRadialGradient(x - 5, y - 6, 3, x, y, orbRadius);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.42, `hsl(${note.hue}, 95%, 74%)`);
    grad.addColorStop(1, `hsl(${note.hue}, 90%, 48%)`);
    ctx.fillStyle = grad;
    ctx.shadowColor = `hsl(${note.hue}, 95%, 62%)`;
    ctx.shadowBlur = nearHit ? 28 : 18;
    ctx.fill();

    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#090d16';
    ctx.shadowBlur = 0;
    ctx.fillText(note.noteName, x, y + 0.5);
    ctx.restore();
  }

  // Floating judgement popups
  for (const popup of game.popups) {
    const t = popup.life / popup.maxLife;
    const alpha = Math.max(1 - Math.pow(t, 1.8), 0);
    const scale = popup.scale * (1 + Math.sin(Math.min(t * 4, 1) * Math.PI) * 0.14);

    ctx.save();
    ctx.translate(popup.x, popup.y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.font = '800 20px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = popup.color;
    ctx.shadowColor = popup.color;
    ctx.shadowBlur = 16;
    ctx.fillText(popup.text, 0, 0);
    ctx.restore();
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

function drawTrails(ctx: CanvasRenderingContext2D, trails: Map<string, Point[]>): void {
  if (trails.size === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';

  for (const points of trails.values()) {
    if (points.length < 2) continue;
    for (let i = 1; i < points.length; i++) {
      const t = i / (points.length - 1);
      ctx.beginPath();
      ctx.moveTo(points[i - 1].x, points[i - 1].y);
      ctx.lineTo(points[i].x, points[i].y);
      ctx.strokeStyle = `rgba(94, 234, 212, ${t * 0.55})`;
      ctx.lineWidth = 1.5 + t * 6.5;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawRipples(ctx: CanvasRenderingContext2D, ripples: RippleEffect[]): void {
  if (ripples.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const r of ripples) {
    const alpha = Math.max(1 - r.life / r.maxLife, 0);
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${r.hue}, 100%, 76%, ${alpha * 0.72})`;
    ctx.lineWidth = 1.5 + alpha * 3.5;
    ctx.stroke();
  }
  ctx.restore();
}

function drawHands(
  ctx: CanvasRenderingContext2D,
  hands: TrackedHand[],
  hasStrings: boolean,
  inGame: boolean,
  solo: SoloGuitar | null,
  freeLeftHandId: string | null,
  freeRightHandId: string | null,
): void {
  for (const hand of hands) {
    ctx.save();
    if (solo) {
      if (hand.id === solo.leftHandId) {
        // Fretting / selector hand (cyan ring at index tip)
        ctx.beginPath();
        ctx.arc(hand.indexTip.x, hand.indexTip.y, 13, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#5eead4';
        ctx.shadowColor = '#5eead4';
        ctx.shadowBlur = 14;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hand.indexTip.x, hand.indexTip.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#ccfbf1';
        ctx.fill();
      } else {
        // Strumming hand (warm orange ring at palm)
        ctx.beginPath();
        ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 20, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(251, 146, 60, 0.16)';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#fdba74';
        ctx.shadowColor = '#fb923c';
        ctx.shadowBlur = 16;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#fff7ed';
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    if (inGame) {
      ctx.beginPath();
      ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 146, 60, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#fdba74';
      ctx.shadowColor = '#fb923c';
      ctx.shadowBlur = 16;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff7ed';
      ctx.fill();
      ctx.restore();
      continue;
    }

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
    } else if (hasStrings && hand.id === freeLeftHandId) {
      // Two-hand Free Mode selector hand (cyan ring at index tip)
      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#5eead4';
      ctx.shadowColor = '#5eead4';
      ctx.shadowBlur = 14;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hand.indexTip.x, hand.indexTip.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ccfbf1';
      ctx.fill();
    } else if (hasStrings && hand.id === freeRightHandId) {
      // Two-hand Free Mode strumming hand (warm orange ring at palm)
      ctx.beginPath();
      ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 20, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 146, 60, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#fdba74';
      ctx.shadowColor = '#fb923c';
      ctx.shadowBlur = 16;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff7ed';
      ctx.fill();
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

export interface FreeSelectionState {
  selectedStringId: number | null;
  selectedPoint: Point | null;
  leftHandId: string | null;
  rightHandId: string | null;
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
  freeSelection: FreeSelectionState,
  clearAll: ClearAllState,
  sparks: SparkParticle[],
  ripples: RippleEffect[],
  trails: Map<string, Point[]>,
  game: RhythmGame | null,
  solo: SoloGuitar | null,
  kidsMode: boolean,
  nowMs: number,
): void {
  drawMirroredVideo(ctx, video, coverRect, canvasWidth, canvasHeight);
  drawVignette(ctx, canvasWidth, canvasHeight);

  if (solo) {
    drawSoloOverlay(ctx, solo, nowMs);
    for (let i = 0; i < solo.strings.length; i++) {
      const isSelected = solo.selectedIndex === i;
      drawActiveString(ctx, solo.strings[i], nowMs, false, solo.selectedIndex !== null && !isSelected);
    }
  } else if (game) {
    for (const active of game.strings) {
      drawActiveString(ctx, active, nowMs, false, false);
    }
    drawGameOverlay(ctx, game, canvasWidth, nowMs, kidsMode);
  } else {
    const hasSelection = freeSelection.selectedStringId !== null;
    for (const active of strings) {
      const isSelected = active.id === freeSelection.selectedStringId;
      drawActiveString(ctx, active, nowMs, true, hasSelection && !isSelected);
    }
    if (hasSelection && freeSelection.selectedPoint) {
      const selected = strings.find((s) => s.id === freeSelection.selectedStringId);
      if (selected) {
        const pulse = (Math.sin(nowMs * 0.012) + 1) * 0.5;
        drawAnchor(ctx, freeSelection.selectedPoint, selected.note.hue, 11, pulse * 0.7);
      }
    }
    if (preview) {
      drawPreview(ctx, preview, nowMs);
    }
  }

  drawRipples(ctx, ripples);
  drawSparks(ctx, sparks);
  drawTrails(ctx, trails);
  const anyStrings = solo ? true : game ? game.strings.length > 0 : strings.length > 0;
  drawHands(
    ctx,
    hands,
    anyStrings,
    game !== null,
    solo,
    freeSelection.leftHandId,
    freeSelection.rightHandId,
  );
  if (!game && !solo) {
    drawClearAllOverlay(ctx, clearAll);
  }
}
