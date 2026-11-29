import { describe, expect, it } from 'vitest';
import { flowRotation, streakSeconds } from './wind';

describe('flowRotation', () => {
  // Streaks are drawn left to right (towards the east); the turn must aim them where the wind goes.
  it.each([
    [270, 0], // from the west: blows east, no turn
    [0, 90], // from the north: blows south, a quarter turn clockwise (down the screen)
    [90, 180], // from the east: blows west
    [180, 270], // from the south: blows north (up the screen)
    [315, 45], // from the north-west: blows south-east
  ])('wind from %i° turns streaks by %i°', (from, turn) => {
    expect(flowRotation(from)).toBe(turn);
  });
});

describe('streakSeconds', () => {
  it('is quicker in a strong wind, within limits', () => {
    expect(streakSeconds(0)).toBe(3.2);
    expect(streakSeconds(22)).toBeCloseTo(2.2);
    expect(streakSeconds(30)).toBeLessThan(streakSeconds(10));
    expect(streakSeconds(200)).toBe(0.9);
  });
});
