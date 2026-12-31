import { StringSynth } from './audio/stringSynth';
import { RhythmGame } from './game/rhythmGame';
import { SoloGuitar } from './game/soloGuitar';
import { computeCoverRect, render } from './render/renderer';
import { StringController } from './string/airString';
import type {
  AppMode,
  AppState,
  CoverRect,
  InstrumentMode,
  NoteInfo,
  SongId,
  TrackedHand,
} from './types';
import { HandTracker } from './vision/handTracker';
import { MotionTracker } from './vision/motionTracker';

const HINT_BY_STATE: Record<AppState, string> = {
  idle: 'Сведи два щипка рядом до вспышки узла и разведи руки',
  arming: 'Удержи щипки вместе до вспышки узла…',
  armed: 'Узел готов! Разводи руки в стороны',
  stretching: 'Отпусти пальцы, чтобы повесить струну',
  ready: 'Левая рука выбирает струну — правая бьёт только её · Кулак — убрать',
  deleting: 'Держи кулак, чтобы убрать струну…',
  clearing_all: 'Держи два кулака, чтобы убрать все струны…',
  solo: 'Левая рука выбирает струну и лад — правая бьёт только её',
  game: 'Бей всей ладонью по струнам или прямо по кольцам в такт!',
};

const video = document.getElementById('webcam') as HTMLVideoElement;
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const overlay = document.getElementById('overlay') as HTMLDivElement;
const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const statusMsg = document.getElementById('status-msg') as HTMLParagraphElement;

const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-btn'));
const kidsBadge = document.getElementById('kids-badge') as HTMLButtonElement;
const hintPill = document.getElementById('hint-pill') as HTMLDivElement;
const noteBadge = document.getElementById('note-badge') as HTMLDivElement;

const muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
const iconSoundOn = document.getElementById('icon-sound-on') as unknown as SVGElement;
const iconSoundOff = document.getElementById('icon-sound-off') as unknown as SVGElement;
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement;
const settingsPopover = document.getElementById('settings-popover') as HTMLElement;

const kidsBtn = document.getElementById('kids-btn') as HTMLButtonElement;
const timbreRockBtn = document.getElementById('timbre-rock') as HTMLButtonElement;
const timbreHarpBtn = document.getElementById('timbre-harp') as HTMLButtonElement;
const songSmokeBtn = document.getElementById('song-smoke') as HTMLButtonElement;
const songSevenBtn = document.getElementById('song-seven') as HTMLButtonElement;
const presetGuitarBtn = document.getElementById('preset-guitar-btn') as HTMLButtonElement;
const clearBtn = document.getElementById('clear-btn') as HTMLButtonElement;
const freeCount = document.getElementById('free-count') as HTMLSpanElement;

const gameHud = document.getElementById('game-hud') as HTMLDivElement;
const songBtn = document.getElementById('song-btn') as HTMLButtonElement;
const songLabel = document.getElementById('song-label') as HTMLSpanElement;
const statScore = document.getElementById('stat-score') as HTMLSpanElement;
const statCombo = document.getElementById('stat-combo') as HTMLSpanElement;
const statAcc = document.getElementById('stat-acc') as HTMLSpanElement;

const tracker = new HandTracker();
const motionTracker = new MotionTracker();
const synth = new StringSynth();
const controller = new StringController();
const rhythmGame = new RhythmGame();
const soloGuitar = new SoloGuitar(window.innerWidth, window.innerHeight);

let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
let coverRect: CoverRect = { drawWidth: viewportWidth, drawHeight: viewportHeight, offsetX: 0, offsetY: 0 };

let appMode: AppMode = 'free';
let instrumentMode: InstrumentMode = 'rock';
let kidsMode = false;
const lastGameLaneHitMs = new Map<number, number>();
const lastFreeStringHitMs = new Map<number, number>();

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
  motionTracker.reset();
  soloGuitar.resize(viewportWidth, viewportHeight);
  if (rhythmGame.isActive()) {
    rhythmGame.resize(viewportWidth, viewportHeight);
  }
}

function setStatus(message: string, isError = false): void {
  statusMsg.textContent = message;
  statusMsg.classList.toggle('error', isError);
}

function setPopoverOpen(open: boolean): void {
  settingsPopover.classList.toggle('hidden', !open);
  menuBtn.setAttribute('aria-expanded', String(open));
}

function syncModeButtons(): void {
  for (const btn of modeButtons) {
    const active = btn.dataset.mode === appMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
}

function syncSongButtons(): void {
  const songId = rhythmGame.getSongId();
  songSmokeBtn.classList.toggle('active', songId === 'smoke');
  songSevenBtn.classList.toggle('active', songId === 'seven_nation');
  songLabel.textContent = rhythmGame.getSongTitle();
}

function syncTimbreButtons(): void {
  timbreRockBtn.classList.toggle('active', instrumentMode === 'rock');
  timbreHarpBtn.classList.toggle('active', instrumentMode === 'harp');
}

function syncKidsUi(): void {
  kidsBtn.classList.toggle('active', kidsMode);
  kidsBtn.setAttribute('aria-pressed', String(kidsMode));
  kidsBtn.textContent = kidsMode ? 'Детский режим: вкл' : 'Детский режим: выкл';
  kidsBadge.classList.toggle('hidden', !kidsMode);
}

function toggleKidsMode(): void {
  kidsMode = !kidsMode;
  rhythmGame.setKidsMode(kidsMode);
  motionTracker.reset();
  lastGameLaneHitMs.clear();
  lastFreeStringHitMs.clear();
  syncKidsUi();
}

function syncHud(): void {
  const state: AppState =
    appMode === 'game' ? 'game' : appMode === 'solo' ? 'solo' : controller.getState();

  if (state !== lastState) {
    lastState = state;
    hintPill.textContent = HINT_BY_STATE[state];
    hintPill.dataset.mode = state;
  }

  const inGame = appMode === 'game';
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
  if (count !== lastCount) {
    lastCount = count;
    freeCount.textContent = String(count);
    clearBtn.disabled = count === 0;
    if (count === 0 && appMode === 'free') {
      lastPlayedNote = null;
    }
  }

  let displayedNote: Pick<NoteInfo, 'noteName' | 'hue'> | null = null;
  if (appMode === 'solo') {
    displayedNote = soloGuitar.selectedNote ?? lastPlayedNote;
  } else if (appMode === 'game') {
    displayedNote = lastPlayedNote;
  } else {
    const previewNote =
      controller.preview?.phase === 'stretching' ? controller.preview.note : null;
    displayedNote = previewNote ?? (count > 0 ? lastPlayedNote : null);
  }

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

function setAppMode(nextMode: AppMode): void {
  if (appMode === nextMode) return;
  appMode = nextMode;

  if (nextMode === 'game') {
    rhythmGame.start(viewportWidth, viewportHeight);
    soloGuitar.resetTracking();
  } else {
    rhythmGame.stop();
  }

  if (nextMode === 'solo') {
    soloGuitar.resize(viewportWidth, viewportHeight);
    soloGuitar.resetTracking();
  }

  lastPlayedNote = null;
  lastState = null;
  syncModeButtons();
  syncSongButtons();
  syncHud();
}

function setInstrumentMode(next: InstrumentMode): void {
  instrumentMode = next;
  synth.setMode(next);
  syncTimbreButtons();
}

function selectSong(songId: SongId): void {
  rhythmGame.setSong(songId);
  syncSongButtons();
  lastPlayedNote = null;
  syncHud();
}

function cycleSong(): void {
  rhythmGame.cycleSong();
  syncSongButtons();
  lastPlayedNote = null;
  syncHud();
}

function loadFreeGuitarPreset(): void {
  setAppMode('free');
  setInstrumentMode('rock');
  controller.loadClassicRockGuitar(viewportWidth, viewportHeight, performance.now());
  lastPlayedNote = null;
  lastState = null;
  setPopoverOpen(false);
  syncHud();
}

function toggleMute(): void {
  const nextMuted = !synth.isMuted();
  synth.setMuted(nextMuted);
  muteBtn.setAttribute('aria-pressed', String(nextMuted));
  iconSoundOn.classList.toggle('hidden', nextMuted);
  iconSoundOff.classList.toggle('hidden', !nextMuted);
}

function clearAllStrings(): void {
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
      if (kidsMode) {
        motionTracker.update(video, coverRect, viewportWidth, viewportHeight);
      }
    }
  }

  if (appMode === 'game') {
    rhythmGame.update(dt, (step) => {
      synth.playBeat(step);
    });
    const onGamePluck = (event: {
      stringId: number;
      point: { x: number; y: number };
      freq: number;
      velocity: number;
      pluckPos: number;
      pan: number;
    }) => {
      if (kidsMode) {
        const last = lastGameLaneHitMs.get(event.stringId) ?? -Infinity;
        if (nowMs - last < 300) return;
        lastGameLaneHitMs.set(event.stringId, nowMs);
      }
      const result = rhythmGame.handleLanePluck(event.stringId, event.point);
      lastPlayedNote = { noteName: result.noteName, hue: result.hue };
      if (result.judgement === 'perfect') {
        controller.spawnBurst(event.point, result.hue, 18, 1.0);
      } else if (result.judgement === 'good') {
        controller.spawnBurst(event.point, result.hue, 12, 0.8);
      }
      synth.pluck(result.freq, event.velocity, event.pluckPos, event.pan);
    };

    controller.updateGamePlucks(
      latestHands,
      rhythmGame.strings,
      rhythmGame.hitY,
      dt,
      nowMs,
      viewportWidth,
      onGamePluck,
    );
    if (kidsMode) {
      controller.updateKidsGameMotion(
        motionTracker,
        rhythmGame.strings,
        rhythmGame.hitY,
        viewportWidth,
        viewportHeight,
        nowMs,
        onGamePluck,
      );
    }
  } else if (appMode === 'solo') {
    soloGuitar.update(latestHands, dt, nowMs, viewportWidth, (event) => {
      lastPlayedNote = { noteName: event.noteName, hue: event.hue };
      controller.spawnBurst(event.point, event.hue, 14, event.velocity);
      synth.pluck(event.freq, event.velocity, event.pluckPos, event.pan);
    });
    controller.updateSoloEffects(latestHands, dt);
  } else {
    const onFreePluck = (event: {
      stringId: number;
      noteName: string;
      hue: number;
      freq: number;
      velocity: number;
      pluckPos: number;
      pan: number;
    }) => {
      if (kidsMode) {
        const last = lastFreeStringHitMs.get(event.stringId) ?? -Infinity;
        if (nowMs - last < 260) return;
        lastFreeStringHitMs.set(event.stringId, nowMs);
      }
      lastPlayedNote = { noteName: event.noteName, hue: event.hue };
      synth.pluck(event.freq, event.velocity, event.pluckPos, event.pan);
    };

    controller.update(latestHands, dt, nowMs, viewportWidth, instrumentMode, onFreePluck);
    if (kidsMode && controller.getState() === 'ready') {
      controller.updateKidsFreeMotion(
        motionTracker,
        viewportWidth,
        viewportHeight,
        nowMs,
        onFreePluck,
      );
    }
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
    {
      selectedStringId: controller.selectedStringId,
      selectedPoint: controller.selectedPoint,
      leftHandId: controller.leftHandId,
      rightHandId: controller.rightHandId,
    },
    controller.clearAll,
    controller.sparks,
    controller.ripples,
    controller.trails,
    appMode === 'game' ? rhythmGame : null,
    appMode === 'solo' ? soloGuitar : null,
    kidsMode,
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

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as AppMode | undefined;
    if (mode) setAppMode(mode);
  });
}

muteBtn.addEventListener('click', toggleMute);
menuBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  const isOpen = !settingsPopover.classList.contains('hidden');
  setPopoverOpen(!isOpen);
});

settingsPopover.addEventListener('click', (event) => {
  event.stopPropagation();
});

document.addEventListener('click', () => {
  setPopoverOpen(false);
});

kidsBtn.addEventListener('click', toggleKidsMode);
kidsBadge.addEventListener('click', toggleKidsMode);
timbreRockBtn.addEventListener('click', () => setInstrumentMode('rock'));
timbreHarpBtn.addEventListener('click', () => setInstrumentMode('harp'));
songSmokeBtn.addEventListener('click', () => selectSong('smoke'));
songSevenBtn.addEventListener('click', () => selectSong('seven_nation'));
songBtn.addEventListener('click', cycleSong);
presetGuitarBtn.addEventListener('click', loadFreeGuitarPreset);
clearBtn.addEventListener('click', clearAllStrings);

window.addEventListener('resize', updateCanvasSize);
window.addEventListener('keydown', (event) => {
  if (event.repeat) return;

  if (event.code === 'Escape') {
    setPopoverOpen(false);
    return;
  }

  if (event.code === 'KeyM') {
    toggleMute();
    return;
  }

  if (event.code === 'KeyK') {
    toggleKidsMode();
    return;
  }

  if (event.code === 'KeyT') {
    setInstrumentMode(instrumentMode === 'rock' ? 'harp' : 'rock');
    return;
  }

  if (!running) return;

  if (event.code === 'Digit1') {
    setAppMode('free');
  } else if (event.code === 'Digit2') {
    setAppMode('solo');
  } else if (event.code === 'Digit3') {
    setAppMode('game');
  } else if (event.code === 'KeyG') {
    setAppMode(appMode === 'game' ? 'free' : 'game');
  } else if (event.code === 'KeyS') {
    setAppMode('solo');
  } else if (event.code === 'KeyR' && appMode === 'game') {
    cycleSong();
  } else if ((event.code === 'KeyC' || event.code === 'Space') && appMode === 'free') {
    event.preventDefault();
    clearAllStrings();
  }
});

window.addEventListener('beforeunload', () => {
  running = false;
  cancelAnimationFrame(rafId);
  tracker.close();
  stream?.getTracks().forEach((track) => track.stop());
});

updateCanvasSize();
syncModeButtons();
syncTimbreButtons();
syncSongButtons();
syncKidsUi();
syncHud();
