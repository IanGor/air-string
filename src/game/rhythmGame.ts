import { AR_GAME_LANES } from '../music/scale';
import type { AirString, FloatingText, GameNote, GameStats, Point } from '../types';

const BPM = 104;
const EIGHTH_SEC = 60 / BPM / 2;
const TRAVEL_TIME_SEC = 1.65;
const PERFECT_WINDOW_SEC = 0.125;
const GOOD_WINDOW_SEC = 0.27;
const LANE_FRACTIONS = [0.18, 0.39, 0.61, 0.82];

// 8-step catchy rock riff patterns (lane indices 0..3)
const RIFF_PATTERNS: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>> = [
  [[0], [], [0], [], [2], [], [1], []],
  [[0], [], [1], [], [2], [], [3], []],
  [[3], [], [2], [], [1], [], [0], []],
  [[0], [], [0], [], [3], [], [2], [1]],
  [[1], [], [1], [], [2], [], [3], []],
  [[0], [], [2], [], [3], [], [2], []],
];

export class RhythmGame {
  public strings: AirString[] = [];
  public notes: GameNote[] = [];
  public popups: FloatingText[] = [];
  public laneFlash: number[] = [0, 0, 0, 0];
  public hitY = 400;
  public topY = 60;
  public stats: GameStats = {
    score: 0,
    combo: 0,
    maxCombo: 0,
    multiplier: 1,
    hits: 0,
    misses: 0,
  };

  private active = false;
  private songTimeSec = 0;
  private nextNoteId = 1;
  private nextBeatStep = 0;
  private nextSpawnStep = 4; // Give player 4 eighth-notes of lead-in
  private viewportWidth = 1280;

  public start(viewportWidth: number, viewportHeight: number): void {
    this.active = true;
    this.songTimeSec = 0;
    this.nextBeatStep = 0;
    this.nextSpawnStep = 4;
    this.notes = [];
    this.popups = [];
    this.laneFlash = [0, 0, 0, 0];
    this.stats = {
      score: 0,
      combo: 0,
      maxCombo: 0,
      multiplier: 1,
      hits: 0,
      misses: 0,
    };
    this.buildLanes(viewportWidth, viewportHeight);
  }

  public stop(): void {
    this.active = false;
    this.notes = [];
    this.popups = [];
  }

  public isActive(): boolean {
    return this.active;
  }

  public resize(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = viewportWidth;
    this.topY = viewportHeight * 0.08;
    this.hitY = viewportHeight * 0.66;

    if (this.strings.length === 4) {
      const y1 = viewportHeight * 0.15;
      const y2 = viewportHeight * 0.86;
      for (let i = 0; i < 4; i++) {
        const x = viewportWidth * LANE_FRACTIONS[i];
        this.strings[i].p1 = { x, y: y1 };
        this.strings[i].p2 = { x, y: y2 };
        this.strings[i].length = y2 - y1;
      }
    } else {
      this.buildLanes(viewportWidth, viewportHeight);
    }
  }

  public getLaneX(lane: number): number {
    return this.strings[lane]?.p1.x ?? this.viewportWidth * LANE_FRACTIONS[lane];
  }

  public update(dt: number, onBeat: (eighthStep: number) => void): void {
    if (!this.active) return;

    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.songTimeSec += safeDt;

    // Fire drum beats strictly on eighth-note grid
    while (this.songTimeSec >= this.nextBeatStep * EIGHTH_SEC) {
      onBeat(this.nextBeatStep);
      this.nextBeatStep += 1;
    }

    // Spawn upcoming notes TRAVEL_TIME_SEC before their hit time
    while (this.nextSpawnStep * EIGHTH_SEC <= this.songTimeSec + TRAVEL_TIME_SEC) {
      const patternIndex = Math.floor(this.nextSpawnStep / 8) % RIFF_PATTERNS.length;
      const stepInPattern = this.nextSpawnStep % 8;
      const lanes = RIFF_PATTERNS[patternIndex][stepInPattern];
      const hitTimeSec = this.nextSpawnStep * EIGHTH_SEC;
      const spawnTimeSec = hitTimeSec - TRAVEL_TIME_SEC;

      for (const lane of lanes) {
        this.spawnNote(lane, spawnTimeSec, hitTimeSec);
      }

      // Add occasional power double-hit on downbeats once combo heats up
      if (this.stats.combo >= 10 && stepInPattern === 0 && lanes.length === 1) {
        const partner = lanes[0] < 2 ? 3 : 0;
        if (partner !== lanes[0]) {
          this.spawnNote(partner, spawnTimeSec, hitTimeSec);
        }
      }

      this.nextSpawnStep += 1;
    }

    // Move notes and detect misses
    const travelDist = Math.max(this.hitY - this.topY, 1);
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const note = this.notes[i];
      if (note.status !== 'active') {
        this.notes.splice(i, 1);
        continue;
      }

      const progress = (this.songTimeSec - note.spawnTimeSec) / TRAVEL_TIME_SEC;
      note.y = this.topY + progress * travelDist;

      if (this.songTimeSec - note.hitTimeSec > GOOD_WINDOW_SEC) {
        note.status = 'missed';
        this.stats.misses += 1;
        this.stats.combo = 0;
        this.stats.multiplier = 1;
        this.spawnPopup(this.getLaneX(note.lane), this.hitY - 22, 'MISS', '#fb7185', 0.95);
        this.notes.splice(i, 1);
      }
    }

    // Decay lane flashes
    for (let i = 0; i < this.laneFlash.length; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - safeDt * 3.8);
    }

    // Decay string vibrations
    for (const s of this.strings) {
      const vib = s.vibration;
      vib.amplitude *= Math.exp(-3.4 * safeDt);
      vib.phase += safeDt * 52;
      vib.glow *= Math.exp(-4.2 * safeDt);
      if (vib.amplitude < 0.08) vib.amplitude = 0;
      if (vib.glow < 0.01) vib.glow = 0;
    }

    // Update floating judgement popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life += safeDt;
      if (p.life >= p.maxLife) {
        this.popups.splice(i, 1);
        continue;
      }
      p.y -= 52 * safeDt;
    }
  }

  public handleLanePluck(
    laneIndex: number,
    hitPoint: Point,
  ): { judgement: 'perfect' | 'good' | 'none'; hue: number } {
    if (laneIndex < 0 || laneIndex >= this.strings.length) {
      return { judgement: 'none', hue: 190 };
    }

    this.laneFlash[laneIndex] = 1.0;

    let bestNote: GameNote | null = null;
    let bestDelta = GOOD_WINDOW_SEC + 1;

    for (const note of this.notes) {
      if (note.status !== 'active' || note.lane !== laneIndex) continue;
      const delta = Math.abs(this.songTimeSec - note.hitTimeSec);
      if (delta <= GOOD_WINDOW_SEC && delta < bestDelta) {
        bestDelta = delta;
        bestNote = note;
      }
    }

    const popupX = this.getLaneX(laneIndex);
    const popupY = Math.min(Math.max(hitPoint.y - 24, this.topY + 40), this.hitY - 22);

    if (!bestNote) {
      this.stats.combo = 0;
      this.stats.multiplier = 1;
      return { judgement: 'none', hue: AR_GAME_LANES[laneIndex].hue };
    }

    bestNote.status = 'hit';
    this.stats.hits += 1;
    this.stats.combo += 1;
    if (this.stats.combo > this.stats.maxCombo) {
      this.stats.maxCombo = this.stats.combo;
    }
    this.stats.multiplier = Math.min(4, 1 + Math.floor(this.stats.combo / 8));

    if (bestDelta <= PERFECT_WINDOW_SEC) {
      this.stats.score += 100 * this.stats.multiplier;
      this.spawnPopup(popupX, popupY, 'PERFECT!', '#5eead4', 1.15);
      return { judgement: 'perfect', hue: 172 };
    }

    this.stats.score += 50 * this.stats.multiplier;
    this.spawnPopup(popupX, popupY, 'GOOD', '#fde047', 1.0);
    return { judgement: 'good', hue: 48 };
  }

  private buildLanes(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = viewportWidth;
    this.topY = viewportHeight * 0.08;
    this.hitY = viewportHeight * 0.66;

    const y1 = viewportHeight * 0.15;
    const y2 = viewportHeight * 0.86;

    this.strings = AR_GAME_LANES.map((note, idx) => {
      const x = viewportWidth * LANE_FRACTIONS[idx];
      return {
        id: idx,
        p1: { x, y: y1 },
        p2: { x, y: y2 },
        length: y2 - y1,
        note,
        vibration: {
          amplitude: 0,
          phase: 0,
          pluckPos: 0.5,
          sign: 1,
          glow: 0,
        },
        createdAt: 0,
        deleteProgress: 0,
        deletePoint: null,
      };
    });
  }

  private spawnNote(lane: number, spawnTimeSec: number, hitTimeSec: number): void {
    const noteInfo = AR_GAME_LANES[lane];
    this.notes.push({
      id: this.nextNoteId++,
      lane,
      spawnTimeSec,
      hitTimeSec,
      y: this.topY,
      hue: noteInfo.hue,
      noteName: noteInfo.noteName,
      status: 'active',
    });
  }

  private spawnPopup(x: number, y: number, text: string, color: string, scale: number): void {
    this.popups.push({
      x,
      y,
      text,
      color,
      life: 0,
      maxLife: 0.62,
      scale,
    });
  }
}
