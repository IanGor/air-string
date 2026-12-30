import { StringSynth } from './audio/stringSynth';
import { RhythmGame } from './game/rhythmGame';
import { computeCoverRect, render } from './render/renderer';
import { StringController } from './string/airString';
import type { AppMode, AppState, CoverRect, InstrumentMode, NoteInfo, TrackedHand } from './types';
import { HandTracker } from './vision/handTracker';

const HINT_BY_STATE: Record<AppState, string> = {
  idle: 'Сведи два щипка рядом до вспышки узла и разведи руки',
  arming: 'Удержи щипки вместе до вспышки узла…',
  armed: 'Узел готов! Разводи руки в стороны',
  stretching: 'Отпусти пальцы, чтобы повесить струну',
  ready: 'Играй указательным пальцем · Кулак на струне — убрать · Два кулака — убрать все',
  deleting: 'Держи кулак, чтобы убрать струну…',
  clearing_all: 'Держи два кулака, чтобы убрать все струны…',
  game: 'Бей всей ладонью по струнам или прямо по кольцам в такт!',
};

const video = document.getElementById('webcam') as HTMLVideoElement;
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const overlay = document.getElementById('overlay') as HTMLDivElement;
const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const statusMsg = document.getElementById('status-msg') as HTMLParagraphElement;

const hintPill = document.getElementById('hint-pill') as HTMLDivElement;
const countPill = document.getElementById('count-pill') as HTMLDivElement;
const noteBadge = document.getElementById('note-badge') as HTMLDivElement;
const guitarBtn = document.getElementById('guitar-btn') as HTMLButtonElement;
const gameBtn = document.getElementById('game-btn') as HTMLButtonElement;
const gameLabel = document.getElementById('game-label') as HTMLSpanElement;
const timbreBtn = document.getElementById('timbre-btn') as HTMLButtonElement;
const timbreLabel = document.getElementById('timbre-label') as HTMLSpanElement;
const clearBtn = document.getElementById('clear-btn') as HTMLButtonElement;
const muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
const muteLabel = document.getElementById('mute-label') as HTMLSpanElement;

const gameHud = document.getElementById('game-hud') as HTMLDivElement;
const songBtn = document.getElementById('song-btn') as HTMLButtonElement;
const songLabel = document.getElementById('song-label') as HTMLSpanElement;
const statScore = document.getElementById('stat-score') as HTMLSpanElement;
const statCombo = document.getElementById('stat-combo') as HTMLSpanElement;
const statAcc = document.getElementById('stat-acc') as HTMLSpanElement;

const tracker = new HandTracker();
const synth = new StringSynth();
const controller = new StringController();
const rhythmGame = new RhythmGame();

let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
let coverRect: CoverRect = { drawWidth: viewportWidth, drawHeight: viewportHeight, offsetX: 0, offsetY: 0 };

let appMode: AppMode = 'free';
let instrumentMode: InstrumentMode = 'rock';

let running = false;
let rafId = 0;
let lastFrameTime = 0;
let lastVideoTime = -1;
let latestHands: TrackedHand[] = [];
let stream: MediaStream | null = null;
let lastState: AppState | null = null;
let lastCount = -1;
let lastNoteLabel = '';
let lastPlayedNote: Pick<NoteInfo, 'noteName' | 'hue'> | null = null;

function updateCanvasSize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  canvas.width = Math.max(1, Math.round(viewportWidth * dpr));
  canvas.height = Math.max(1, Math.round(viewportHeight * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  coverRect = computeCoverRect(video.videoWidth, video.videoHeight, viewportWidth, viewportHeight);
  if (rhythmGame.isActive()) {
    rhythmGame.resize(viewportWidth, viewportHeight);
  }
}

function setStatus(message: string, isError = false): void {
  statusMsg.textContent = message;
  statusMsg.classList.toggle('error', isError);
}

function syncHud(): void {
  const inGame = appMode === 'game';
  const state: AppState = inGame ? 'game' : controller.getState();

  if (state !== lastState) {
    lastState = state;
    hintPill.textContent = HINT_BY_STATE[state];
    hintPill.dataset.mode = state;
  }

  gameHud.classList.toggle('hidden', !inGame);
  if (inGame) {
    songLabel.textContent = rhythmGame.getSongTitle();
    const s = rhythmGame.stats;
    statScore.textContent = String(s.score);
    statCombo.innerHTML = `${s.combo} <small id="stat-mult">x${s.multiplier}</small>`;
    const total = s.hits + s.misses;
    statAcc.textContent = total > 0 ? `${Math.round((s.hits / total) * 100)}%` : '—';
  }

  const count = controller.strings.length;
  if (inGame) {
    countPill.classList.add('hidden');
    clearBtn.disabled = true;
    lastCount = -1;
  } else if (count !== lastCount) {
    lastCount = count;
    clearBtn.disabled = count === 0;
    if (count > 0) {
      countPill.textContent = `Струн: ${count}`;
      countPill.classList.remove('hidden');
    } else {
      countPill.classList.add('hidden');
      lastPlayedNote = null;
    }
  }

  const previewNote =
    !inGame && controller.preview?.phase === 'stretching' ? controller.preview.note : null;
  const displayedNote = previewNote ?? (inGame || count > 0 ? lastPlayedNote : null);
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
  }
}

function loadSoloGuitar(): void {
  if (appMode === 'game') {
    appMode = 'free';
    rhythmGame.stop();
    gameBtn.setAttribute('aria-pressed', 'false');
    gameLabel.textContent = 'AR-Игра';
  }
  instrumentMode = 'rock';
  synth.setMode('rock');
  timbreLabel.textContent = 'Рок-гитара';
  controller.loadClassicRockGuitar(viewportWidth, viewportHeight, performance.now());
  lastPlayedNote = null;
  lastState = null;
  syncHud();
}

function toggleGameMode(): void {
  if (appMode === 'free') {
    appMode = 'game';
    rhythmGame.start(viewportWidth, viewportHeight);
    gameBtn.setAttribute('aria-pressed', 'true');
    gameLabel.textContent = 'Выйти из игры';
  } else {
    appMode = 'free';
    rhythmGame.stop();
    gameBtn.setAttribute('aria-pressed', 'false');
    gameLabel.textContent = 'AR-Игра';
  }
  lastState = null;
  syncHud();
}

function cycleSong(): void {
  if (appMode !== 'game') return;
  rhythmGame.cycleSong();
  songLabel.textContent = rhythmGame.getSongTitle();
  lastPlayedNote = null;
  syncHud();
}

function toggleTimbre(): void {
  instrumentMode = instrumentMode === 'rock' ? 'harp' : 'rock';
  synth.setMode(instrumentMode);
  timbreLabel.textContent = instrumentMode === 'rock' ? 'Рок-гитара' : 'Арфа';
}

function toggleMute(): void {
  const nextMuted = !synth.isMuted();
  synth.setMuted(nextMuted);
  muteBtn.setAttribute('aria-pressed', String(nextMuted));
  muteLabel.textContent = nextMuted ? 'Без звука' : 'Звук вкл';
}

function clearAllStrings(): void {
  if (appMode === 'game') return;
  controller.clearAllStrings();
  lastPlayedNote = null;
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

  if (appMode === 'game') {
    rhythmGame.update(dt, (step) => {
      synth.playBeat(step);
    });
    controller.updateGamePlucks(
      latestHands,
      rhythmGame.strings,
      rhythmGame.hitY,
      dt,
      nowMs,
      viewportWidth,
      (event) => {
        const result = rhythmGame.handleLanePluck(event.stringId, event.point);
        lastPlayedNote = { noteName: result.noteName, hue: result.hue };
        if (result.judgement === 'perfect') {
          controller.spawnBurst(event.point, result.hue, 18, 1.0);
        } else if (result.judgement === 'good') {
          controller.spawnBurst(event.point, result.hue, 12, 0.8);
        }
        synth.pluck(result.freq, event.velocity, event.pluckPos, event.pan);
      },
    );
  } else {
    controller.update(latestHands, dt, nowMs, viewportWidth, instrumentMode, (event) => {
      lastPlayedNote = { noteName: event.noteName, hue: event.hue };
      synth.pluck(event.freq, event.velocity, event.pluckPos, event.pan);
    });
  }

  render(
    ctx,
    video,
    coverRect,
    viewportWidth,
    viewportHeight,
    latestHands,
    controller.preview,
    controller.strings,
    controller.clearAll,
    controller.sparks,
    controller.ripples,
    controller.trails,
    appMode === 'game' ? rhythmGame : null,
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
    synth.setMode(instrumentMode);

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

guitarBtn.addEventListener('click', loadSoloGuitar);
gameBtn.addEventListener('click', toggleGameMode);
songBtn.addEventListener('click', cycleSong);
timbreBtn.addEventListener('click', toggleTimbre);
clearBtn.addEventListener('click', clearAllStrings);
muteBtn.addEventListener('click', toggleMute);

window.addEventListener('resize', updateCanvasSize);
window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  if (event.code === 'KeyS') {
    if (running) {
      loadSoloGuitar();
    }
  } else if (event.code === 'KeyG') {
    if (running) {
      toggleGameMode();
    }
  } else if (event.code === 'KeyR') {
    if (running && appMode === 'game') {
      cycleSong();
    }
  } else if (event.code === 'KeyT') {
    toggleTimbre();
  } else if (event.code === 'KeyC' || event.code === 'Space') {
    if (running && appMode === 'free') {
      event.preventDefault();
      clearAllStrings();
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
