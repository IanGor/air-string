import { describe, expect, it } from 'vitest';
import type { AirString, PluckEvent, Point, TrackedHand } from '../types';
import { StringController } from './airString';

function makeHand(
  id: string,
  palm: Point,
  overrides: Partial<TrackedHand> = {},
): TrackedHand {
  const indexTip = overrides.indexTip ?? { x: palm.x, y: palm.y - 20 };
  const middleTip = overrides.middleTip ?? { x: palm.x + 8, y: palm.y - 22 };
  return {
    id,
    handedness: id,
    indexTip,
    middleTip,
    thumbTip: overrides.thumbTip ?? { x: palm.x - 16, y: palm.y - 6 },
    pinchPoint: overrides.pinchPoint ?? { x: palm.x - 8, y: palm.y - 12 },
    palmCenter: palm,
    isPinching: overrides.isPinching ?? false,
    isFist: overrides.isFist ?? false,
    isIndexExtended: overrides.isIndexExtended ?? true,
    landmarks: overrides.landmarks ?? [],
  };
}

function makeVerticalLane(id: number, x: number, y1 = 100, y2 = 620): AirString {
  return {
    id,
    p1: { x, y: y1 },
    p2: { x, y: y2 },
    length: y2 - y1,
    note: { noteName: 'G3', freq: 196, hue: 350 },
    vibration: { amplitude: 0, phase: 0, pluckPos: 0.5, sign: 1, glow: 0 },
    createdAt: 0,
    deleteProgress: 0,
    deletePoint: null,
  };
}

describe('StringController AR-Game single-pass guarantee', () => {
  it('fires once on forward swipe, ignores immediate return swipe, and fires again on next forward swipe', () => {
    const controller = new StringController();
    const lane = makeVerticalLane(0, 300, 100, 620);
    const hitY = 420;
    const events: PluckEvent[] = [];
    const dt = 0.016;
    let nowMs = 0;

    const step = (x: number, y = 240) => {
      nowMs += dt * 1000;
      controller.updateGamePlucks(
        [makeHand('Right', { x, y }, { middleTip: { x: x + 28, y: y - 10 } })],
        [lane],
        hitY,
        dt,
        nowMs,
        1280,
        (ev) => events.push(ev),
      );
    };

    // Prime hand entry
    step(220);
    // Forward swipe left -> right across x=300
    for (const x of [245, 270, 295, 320, 345, 370]) {
      step(x);
    }
    expect(events).toHaveLength(1);

    // Immediate return swipe right -> left across x=300 (within 900ms lockout)
    for (const x of [345, 320, 295, 270, 245, 220]) {
      step(x);
    }
    expect(events).toHaveLength(1);

    // Wait past grace window + cooldown, then do another forward swipe left -> right
    nowMs += 400;
    step(220);
    for (const x of [245, 270, 295, 320, 345, 370]) {
      step(x);
    }
    expect(events).toHaveLength(2);
  });

  it('fires once on direct ring tap and ignores reversing back through the string/ring', () => {
    const controller = new StringController();
    const lane = makeVerticalLane(0, 300, 100, 620);
    const hitY = 420;
    const events: PluckEvent[] = [];
    const dt = 0.016;
    let nowMs = 0;

    const step = (x: number, y = hitY) => {
      nowMs += dt * 1000;
      controller.updateGamePlucks(
        [makeHand('Right', { x, y }, { middleTip: { x: x + 15, y: y - 10 } })],
        [lane],
        hitY,
        dt,
        nowMs,
        1280,
        (ev) => events.push(ev),
      );
    };

    // Enter target ring moving right
    step(210);
    step(240);
    step(270); // enters radius 54 from x=300 -> ring tap hit #1
    step(300);
    step(330);
    step(360);
    expect(events).toHaveLength(1);

    // Reverse back left through ring and string -> must NOT trigger a second hit
    for (const x of [335, 310, 285, 260, 235, 210]) {
      step(x);
    }
    expect(events).toHaveLength(1);

    // After grace window and full exit, a new forward pass triggers hit #2
    nowMs += 450;
    step(200);
    step(235);
    step(270);
    step(310);
    step(350);
    expect(events).toHaveLength(2);
  });
});

describe('StringController Free Mode two-hand rule', () => {
  it('plays ONLY the string selected by the left hand when right hand sweeps across all 6 strings', () => {
    const controller = new StringController();
    const width = 1280;
    const height = 720;
    controller.loadClassicRockGuitar(width, height, 0);

    expect(controller.strings).toHaveLength(6);
    const targetString = controller.strings[2]; // D3
    expect(targetString.note.noteName).toBe('D3');

    const leftAnchor: Point = {
      x: targetString.p1.x + 80,
      y: targetString.p1.y + (targetString.p2.y - targetString.p1.y) * 0.1,
    };

    const events: PluckEvent[] = [];
    const dt = 0.016;
    let nowMs = 500; // past creation grace window

    // Sweep right hand from above all strings down below all strings (~96ms single strum)
    const ys = [140, 220, 300, 380, 460, 540, 620];
    for (const y of ys) {
      nowMs += dt * 1000;
      const leftHand = makeHand('Left', { x: leftAnchor.x, y: leftAnchor.y + 10 }, {
        indexTip: leftAnchor,
      });
      const rightHand = makeHand('Right', { x: 860, y }, {
        indexTip: { x: 860, y: y - 16 },
      });
      controller.update([leftHand, rightHand], dt, nowMs, width, 'rock', (ev) => {
        events.push(ev);
      });
    }

    expect(controller.selectedStringId).toBe(targetString.id);
    expect(events).toHaveLength(1);
    expect(events[0].stringId).toBe(targetString.id);
    expect(events[0].noteName).toBe('D3');
  });

  it('does not sweep strings when only one hand moves across them', () => {
    const controller = new StringController();
    controller.loadClassicRockGuitar(1280, 720, 0);

    const events: PluckEvent[] = [];
    const dt = 0.016;
    let nowMs = 500;

    for (const y of [160, 240, 320, 400, 480, 560, 620]) {
      nowMs += dt * 1000;
      const singleHand = makeHand('Right', { x: 820, y }, { indexTip: { x: 820, y: y - 15 } });
      controller.update([singleHand], dt, nowMs, 1280, 'rock', (ev) => events.push(ev));
    }

    expect(events).toHaveLength(0);
  });
});
