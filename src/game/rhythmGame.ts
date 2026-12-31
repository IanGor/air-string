import type {
  AirString,
  FloatingText,
  GameNote,
  GameStats,
  NoteInfo,
  Point,
  SongId,
} from '../types';

const TRAVEL_TIME_SEC = 1.85;
const PERFECT_WINDOW_SEC = 0.16;
const GOOD_WINDOW_SEC = 0.34;
const LEAD_IN_BEATS = 2;
const LANE_FRACTIONS = [0.18, 0.39, 0.61, 0.82];

interface RiffNoteSpec {
  beat: number;
  lane: number;
  freq: number;
  noteName: string;
}

interface SongDefinition {
  id: SongId;
  title: string;
  bpm: number;
  loopBeats: number;
  lanes: NoteInfo[];
  notes: RiffNoteSpec[];
}

const SONGS: Record<SongId, SongDefinition> = {
  smoke: {
    id: 'smoke',
    title: 'Smoke on the Water',
    bpm: 110,
    loopBeats: 16,
    lanes: [
      { noteName: 'G3', freq: 196.0, hue: 350 },
      { noteName: 'Bb3', freq: 233.08, hue: 24 },
      { noteName: 'C4', freq: 261.63, hue: 48 },
      { noteName: 'Db4', freq: 277.18, hue: 190 },
    ],
    notes: [
      { beat: 0, lane: 0, freq: 196.0, noteName: 'G3' },
      { beat: 1, lane: 1, freq: 233.08, noteName: 'Bb3' },
      { beat: 2, lane: 2, freq: 261.63, noteName: 'C4' },
      { beat: 3.5, lane: 0, freq: 196.0, noteName: 'G3' },
      { beat: 4.5, lane: 1, freq: 233.08, noteName: 'Bb3' },
      { beat: 5.5, lane: 3, freq: 277.18, noteName: 'Db4' },
      { beat: 6, lane: 2, freq: 261.63, noteName: 'C4' },
      { beat: 8, lane: 0, freq: 196.0, noteName: 'G3' },
      { beat: 9, lane: 1, freq: 233.08, noteName: 'Bb3' },
      { beat: 10, lane: 2, freq: 261.63, noteName: 'C4' },
      { beat: 11.5, lane: 1, freq: 233.08, noteName: 'Bb3' },
      { beat: 12.5, lane: 0, freq: 196.0, noteName: 'G3' },
    ],
  },
  seven_nation: {
    id: 'seven_nation',
    title: 'Seven Nation Army',
    bpm: 118,
    loopBeats: 16,
    lanes: [
      { noteName: 'B2/C3', freq: 123.47, hue: 350 },
      { noteName: 'D3', freq: 146.83, hue: 24 },
      { noteName: 'E3', freq: 164.81, hue: 48 },
      { noteName: 'G3', freq: 196.0, hue: 190 },
    ],
    notes: [
      // First 8-beat phrase
      { beat: 0, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 1.5, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 2.0, lane: 3, freq: 196.0, noteName: 'G3' },
      { beat: 2.75, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 3.5, lane: 1, freq: 146.83, noteName: 'D3' },
      { beat: 4.0, lane: 0, freq: 130.81, noteName: 'C3' },
      { beat: 6.0, lane: 0, freq: 123.47, noteName: 'B2' },
      // Second 8-beat phrase with turnaround
      { beat: 8, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 9.5, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 10.0, lane: 3, freq: 196.0, noteName: 'G3' },
      { beat: 10.75, lane: 2, freq: 164.81, noteName: 'E3' },
      { beat: 11.5, lane: 1, freq: 146.83, noteName: 'D3' },
      { beat: 12.0, lane: 0, freq: 130.81, noteName: 'C3' },
      { beat: 13.0, lane: 1, freq: 146.83, noteName: 'D3' },
      { beat: 13.5, lane: 0, freq: 130.81, noteName: 'C3' },
      { beat: 14.0, lane: 0, freq: 123.47, noteName: 'B2' },
    ],
  },
};

const SONG_ORDER: SongId[] = ['smoke', 'seven_nation'];

export interface LanePluckResult {
  judgement: 'perfect' | 'good' | 'none';
  hue: number;
  freq: number;
  noteName: string;
}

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

  private songId: SongId = 'smoke';
  private kidsMode = false;
  private active = false;
  private songTimeSec = 0;
  private nextNoteId = 1;
  private nextBeatStep = 0;
  private nextLoopIndex = 0;
  private nextSpecIndex = 0;
  private viewportWidth = 1280;
  private viewportHeight = 720;

  public setKidsMode(enabled: boolean): void {
    if (this.kidsMode === enabled) return;
    this.kidsMode = enabled;
    if (this.active) {
      this.start(this.viewportWidth, this.viewportHeight);
    }
  }

  public isKidsMode(): boolean {
    return this.kidsMode;
  }

  private getEffectiveBpm(): number {
    return SONGS[this.songId].bpm * (this.kidsMode ? 0.72 : 1.0);
  }

  private getTravelTimeSec(): number {
    return this.kidsMode ? 2.35 : TRAVEL_TIME_SEC;
  }

  private getPerfectWindowSec(): number {
    return this.kidsMode ? 0.24 : PERFECT_WINDOW_SEC;
  }

  private getGoodWindowSec(): number {
    return this.kidsMode ? 0.48 : GOOD_WINDOW_SEC;
  }

  public getSongId(): SongId {
    return this.songId;
  }

  public getSongTitle(): string {
    return SONGS[this.songId].title;
  }

  public setSong(songId: SongId): void {
    this.songId = songId;
    if (this.active) {
      this.start(this.viewportWidth, this.viewportHeight);
    }
  }

  public cycleSong(): SongId {
    const currentIdx = SONG_ORDER.indexOf(this.songId);
    const nextId = SONG_ORDER[(currentIdx + 1) % SONG_ORDER.length];
    this.setSong(nextId);
    return nextId;
  }

  public start(viewportWidth: number, viewportHeight: number): void {
    this.active = true;
    this.songTimeSec = 0;
    this.nextBeatStep = 0;
    this.nextLoopIndex = 0;
    this.nextSpecIndex = 0;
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
    this.viewportHeight = viewportHeight;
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

    const song = SONGS[this.songId];
    const beatSec = 60 / this.getEffectiveBpm();
    const eighthSec = beatSec / 2;
    const travelSec = this.getTravelTimeSec();
    const goodWindowSec = this.getGoodWindowSec();

    // Fire drum beats strictly on eighth-note grid
    while (this.songTimeSec >= this.nextBeatStep * eighthSec) {
      onBeat(this.nextBeatStep);
      this.nextBeatStep += 1;
    }

    // Spawn upcoming notes travelSec ahead of their exact beat timestamp
    const horizonSec = this.songTimeSec + travelSec;
    while (true) {
      const spec = song.notes[this.nextSpecIndex];
      const beatTime = LEAD_IN_BEATS + this.nextLoopIndex * song.loopBeats + spec.beat;
      const hitTimeSec = beatTime * beatSec;
      if (hitTimeSec > horizonSec) break;

      const spawnTimeSec = hitTimeSec - travelSec;
      this.spawnNote(spec, song.lanes[spec.lane].hue, spawnTimeSec, hitTimeSec);

      this.nextSpecIndex += 1;
      if (this.nextSpecIndex >= song.notes.length) {
        this.nextSpecIndex = 0;
        this.nextLoopIndex += 1;
      }
    }

    // Move notes and detect misses
    const travelDist = Math.max(this.hitY - this.topY, 1);
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const note = this.notes[i];
      if (note.status !== 'active') {
        this.notes.splice(i, 1);
        continue;
      }

      const progress = (this.songTimeSec - note.spawnTimeSec) / travelSec;
      note.y = this.topY + progress * travelDist;

      if (this.songTimeSec - note.hitTimeSec > goodWindowSec) {
        note.status = 'missed';
        this.stats.misses += 1;
        this.stats.combo = 0;
        this.stats.multiplier = 1;
        this.spawnPopup(this.getLaneX(note.lane), this.hitY - 24, 'MISS', '#fb7185', 0.95);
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

  public handleLanePluck(laneIndex: number, hitPoint: Point): LanePluckResult {
    const song = SONGS[this.songId];
    const defaultLane = song.lanes[laneIndex] ?? song.lanes[0];
    if (laneIndex < 0 || laneIndex >= this.strings.length) {
      return {
        judgement: 'none',
        hue: defaultLane.hue,
        freq: defaultLane.freq,
        noteName: defaultLane.noteName,
      };
    }

    this.laneFlash[laneIndex] = 1.0;

    const goodWindowSec = this.getGoodWindowSec();
    const perfectWindowSec = this.getPerfectWindowSec();

    let bestNote: GameNote | null = null;
    let bestDelta = goodWindowSec + 1;

    for (const note of this.notes) {
      if (note.status !== 'active' || note.lane !== laneIndex) continue;
      const delta = Math.abs(this.songTimeSec - note.hitTimeSec);
      if (delta <= goodWindowSec && delta < bestDelta) {
        bestDelta = delta;
        bestNote = note;
      }
    }

    const popupX = this.getLaneX(laneIndex);
    const popupY = Math.min(Math.max(hitPoint.y - 24, this.topY + 40), this.hitY - 24);

    if (!bestNote) {
      this.stats.combo = 0;
      this.stats.multiplier = 1;
      return {
        judgement: 'none',
        hue: defaultLane.hue,
        freq: defaultLane.freq,
        noteName: defaultLane.noteName,
      };
    }

    bestNote.status = 'hit';
    this.stats.hits += 1;
    this.stats.combo += 1;
    if (this.stats.combo > this.stats.maxCombo) {
      this.stats.maxCombo = this.stats.combo;
    }
    this.stats.multiplier = Math.min(4, 1 + Math.floor(this.stats.combo / 8));

    if (bestDelta <= perfectWindowSec) {
      this.stats.score += 100 * this.stats.multiplier;
      this.spawnPopup(popupX, popupY, 'PERFECT!', '#5eead4', 1.15);
      return {
        judgement: 'perfect',
        hue: 172,
        freq: bestNote.freq,
        noteName: bestNote.noteName,
      };
    }

    this.stats.score += 50 * this.stats.multiplier;
    this.spawnPopup(popupX, popupY, 'GOOD', '#fde047', 1.0);
    return {
      judgement: 'good',
      hue: 48,
      freq: bestNote.freq,
      noteName: bestNote.noteName,
    };
  }

  private buildLanes(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.topY = viewportHeight * 0.08;
    this.hitY = viewportHeight * 0.66;

    const y1 = viewportHeight * 0.15;
    const y2 = viewportHeight * 0.86;
    const lanes = SONGS[this.songId].lanes;

    this.strings = lanes.map((note, idx) => {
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

  private spawnNote(spec: RiffNoteSpec, hue: number, spawnTimeSec: number, hitTimeSec: number): void {
    this.notes.push({
      id: this.nextNoteId++,
      lane: spec.lane,
      spawnTimeSec,
      hitTimeSec,
      y: this.topY,
      hue,
      freq: spec.freq,
      noteName: spec.noteName,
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
