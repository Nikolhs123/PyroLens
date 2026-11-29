import { describe, expect, it } from 'vitest';
import { REACH, nearest } from './mapPick';

const at = (item: string, x: number, y: number, radius = 6) => ({ item, x, y, radius });

describe('nearest', () => {
  it('picks a marker the point is inside', () => {
    expect(nearest([at('a', 100, 100)], 103, 102, REACH.mouse)).toBe('a');
  });

  it('picks a marker just beside a tap, within a finger of its edge', () => {
    // 9 px from the centre of a 6 px marker: a miss for an exact hit test, a hit for a finger.
    expect(nearest([at('a', 100, 100)], 109, 100, REACH.touch)).toBe('a');
    expect(nearest([at('a', 100, 100)], 100 + 6 + REACH.touch, 100, REACH.touch)).toBe('a');
  });

  it('ignores markers out of reach', () => {
    expect(nearest([at('a', 100, 100)], 100 + 6 + REACH.touch + 1, 100, REACH.touch)).toBeNull();
    expect(nearest([at('a', 100, 100)], 115, 100, REACH.mouse)).toBeNull();
    expect(nearest([], 0, 0, REACH.touch)).toBeNull();
  });

  it('prefers the marker whose edge is nearest', () => {
    const small = at('small', 100, 100, 3);
    const big = at('big', 130, 100, 12);
    // 14 px from the small one's edge (17 - 3), 1 px from the big one's (13 - 12).
    expect(nearest([small, big], 117, 100, REACH.touch)).toBe('big');
  });

  it('between overlapping markers, prefers the closer centre', () => {
    expect(nearest([at('a', 100, 100, 10), at('b', 106, 100, 10)], 105, 100, REACH.touch)).toBe('b');
  });
});
