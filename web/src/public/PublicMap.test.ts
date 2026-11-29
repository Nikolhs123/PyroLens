import { describe, expect, it } from 'vitest';
import type { PublicFire } from '../api';
import { describeFire } from './PublicMap';

const NOW = Date.parse('2026-08-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const fire = (over: Partial<PublicFire>): PublicFire => ({
  id: 1,
  status: 'detected',
  latitude: 38.05,
  longitude: 23.85,
  dangerRating: null,
  lastSeenAt: hoursAgo(3),
  ...over,
});

describe('describeFire', () => {
  it('explains a satellite-only spot', () => {
    const d = describeFire(fire({ status: 'detected', dangerRating: 'veryHigh' }), NOW);
    expect(d.status.text).toBe('Seen by satellite, not confirmed');
    expect(d.meta).toBe('Last seen 3 h ago · very high fire danger');
    expect(d.note).toMatch(/farm burning/);
    expect(d.title).not.toBe('');
  });

  it('uses the public words for fires the dispatchers handle', () => {
    const d = describeFire(fire({ status: 'active', lastSeenAt: hoursAgo(80) }), NOW);
    expect(d.status.text).toBe('Being fought');
    expect(d.note).toBeNull();
  });

  it('calls an old detection earlier this week, without a danger rating', () => {
    const d = describeFire(fire({ status: 'detected', dangerRating: 'high', lastSeenAt: hoursAgo(72) }), NOW);
    expect(d.status.text).toBe('Earlier this week');
    expect(d.meta).toBe('Last seen 3 d ago');
    expect(d.note).toBeNull();
  });
});
