import { StringSynth } from './audio/stringSynth';
import { computeCoverRect, render } from './render/renderer';
import { StringController } from './string/airString';
import type { AppState, CoverRect, TrackedHand } from './types';
import { HandTracker } from './vision/handTracker';

const HINT_BY_STATE: Record<AppState, string> = {
  idle: 'Сведи пальцы обеих рук в щипок и разведи в стороны',
  stretching: 'Отпусти пальцы, чтобы повесить струну в воздухе',
  ready: 'Проведи указательным пальцем сквозь струну, чтобы сыграть',
};

const video = document.getElementById('webcam') as HTMLVideoElement;
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const overlay = document.getElementById('overlay') as HTMLDivElement;
const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const statusMsg = document.getElementById('status-msg') as HTMLParagraphElement;

const hintPill = document.getElementById('hint-pill') as HTMLDivElement;
const noteBadge = document.getElementById('note-badge') as HTMLDivElement;
const clearBtn = document.getElementById('clear-btn') as HTMLButtonElement;
const muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
const muteLabel = document.getElementById('mute-label') as HTMLSpanElement;

const tracker = new HandTracker();
const synth = new StringSynth();
const controller = new StringController();

let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
let coverRect: CoverRect = { drawWidth: viewportWidth, drawHeight: viewportHeight, offsetX: 0, offsetY: 0 };

let running = false;
let rafId = 0;
let lastFrameTime = 0;
let lastVideoTime = -1;
let latestHands: TrackedHand[] = [];
let stream: MediaStream | null = null;
let lastState: AppState | null = null;
let lastNoteLabel = '';

function updateCanvasSize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  canvas.width = Math.max(1, Math.round(viewportWidth * dpr));
  canvas.height = Math.max(1, Math.round(viewportHeight * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  coverRect = computeCoverRect(video.videoWidth, video.videoHeight, viewportWidth, viewportHeight);
}

function setStatus(message: string, isError = false): void {
  statusMsg.textContent = message;
  statusMsg.classList.toggle('error', isError);
}

function syncHud(): void {
  const state = controller.getState();
  if (state !== lastState) {
    lastState = state;
    hintPill.textContent = HINT_BY_STATE[state];
    hintPill.dataset.mode = state;
    clearBtn.disabled = controller.active === null;
  }

  const displayedNote = controller.draft?.note ?? controller.active?.note ?? null;
  const noteText = displayedNote ? displayedNote.noteName : '';
  if (noteText !== lastNoteLabel) {
    lastNoteLabel = noteText;
    if (displayedNote) {
      noteBadge.textContent = displayedNote.noteName;
      noteBadge.style.borderColor = `hsla(${displayedNote.hue}, 90%, 70%, 0.72)`;
      noteBadge.style.color = `hsl(${displayedNote.hue}, 95%, 86%)`;
      noteBadge.classList.remove('hidden');
    } else {
      noteBadge.classList.add('hidden');
    }
    clearBtn.disabled = controller.active === null;
  }
}

function toggleMute(): void {
  const nextMuted = !synth.isMuted();
  synth.setMuted(nextMuted);
  muteBtn.setAttribute('aria-pressed', String(nextMuted));
  muteLabel.textContent = nextMuted ? 'Без звука' : 'Звук вкл';
}

function clearString(): void {
  controller.clear();
  syncHud();
}

function frame(nowMs: number): void {
  if (!running) return;

  const dt = lastFrameTime ? (nowMs - lastFrameTime) / 1000 : 1 / 60;
  lastFrameTime = nowMs;

  if (video.readyState >= 2) {
    coverRect = computeCoverRect(video.videoWidth, video.videoHeight, viewportWidth, viewportHeight);
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      latestHands = tracker.detect(video, nowMs, coverRect);
    }
  }

  controller.update(latestHands, dt, nowMs, viewportWidth, (event) => {
    synth.pluck(event.freq, event.velocity, event.pluckPos, event.pan);
  });

  render(
    ctx,
    video,
    coverRect,
    viewportWidth,
    viewportHeight,
    latestHands,
    controller.draft,
    controller.active,
    controller.sparks,
    nowMs,
  );

  syncHud();
  rafId = requestAnimationFrame(frame);
}

async function startDemo(): Promise<void> {
  startBtn.disabled = true;
  setStatus('Подключаем звук и камеру…');

  try {
    await synth.init();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Браузер не поддерживает доступ к камере (нужен localhost или HTTPS).');
    }

    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'user',
      },
      audio: false,
    });

    video.srcObject = stream;
    await video.play();
    updateCanvasSize();

    setStatus('Загружаем модель трекинга рук…');
    await tracker.init();

    overlay.classList.add('hidden');
    setStatus('');
    running = true;
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    const message =
      err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Доступ к камере отклонён. Разрешите использование камеры и попробуйте снова.'
        : err instanceof Error
          ? err.message
          : 'Не удалось запустить камеру или модель трекинга.';
    setStatus(message, true);
    startBtn.disabled = false;
  }
}

startBtn.addEventListener('click', () => {
  void startDemo();
});

clearBtn.addEventListener('click', clearString);
muteBtn.addEventListener('click', toggleMute);

window.addEventListener('resize', updateCanvasSize);
window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  if (event.code === 'KeyC' || event.code === 'Space') {
    if (running) {
      event.preventDefault();
      clearString();
    }
  } else if (event.code === 'KeyM') {
    toggleMute();
  }
});

window.addEventListener('beforeunload', () => {
  running = false;
  cancelAnimationFrame(rafId);
  tracker.close();
  stream?.getTracks().forEach((track) => track.stop());
});

updateCanvasSize();
syncHud();
