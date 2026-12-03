import { describe, expect, it } from 'vitest';
import type { SummaryFacts } from './api';
import { authorNote, comparedWithBefore, costLine, factTiles, summaryKindLabel, unitKinds } from './summaries';

const facts: SummaryFacts = {
  period: '10–16 August 2026',
  from: 'Mon 10 Aug 00:00',
  to: 'Mon 17 Aug 00:00',
  writtenAt: 'Mon 17 Aug 10:00',
  fires: { seen: 4, new: 3, newPeriodBefore: 5, pixels: 41, industrialPixels: 2, confirmed: 1, contained: 0, closed: 1, falseAlarms: 1, onBoardNow: 2 },
  danger: { highest: 'very high', firesVeryHighOrWorse: 1 },
  response: { unitsSent: 3, unitsSentByKind: { aircraft: 2, engine: 1 }, firesWithUnits: 1, airspaceReservations: 1 },
  reports: { received: 2, smoke: 1, flames: 1, other: 0, dismissed: 1, stillNew: 0 },
  topFires: [],
};

describe('weekly summaries', () => {
  it('names the kind of summary', () => {
    expect(summaryKindLabel('weekly')).toBe('Weekly summary');
    expect(summaryKindLabel('onDemand')).toBe('Last 7 days');
  });

  it('says plainly who wrote the text', () => {
    expect(authorNote({ model: 'openai/gpt-oss-120b' })).toContain('AI model (openai/gpt-oss-120b)');
    expect(authorNote({ model: 'none' })).toContain('no AI model was used');
  });

  it('lists the units sent by kind, with plurals', () => {
    expect(unitKinds({ aircraft: 2, engine: 1 })).toBe('2 aircraft, 1 engine');
    expect(unitKinds({ helicopter: 3, crew: 0 })).toBe('3 helicopters');
    expect(unitKinds({})).toBe('');
  });

  it('compares new fires with the week before', () => {
    expect(comparedWithBefore(3, 5)).toBe('down from 5 the week before');
    expect(comparedWithBefore(6, 2)).toBe('up from 2 the week before');
    expect(comparedWithBefore(0, 0)).toBe('same as the week before');
  });

  it('turns the facts into tiles', () => {
    const tiles = factTiles(facts);
    expect(tiles.map((t) => t.label)).toEqual(['Fires seen', 'Satellite pixels', 'Units sent', 'Airspace', 'Reports', 'Top danger']);
    expect(tiles[0]).toEqual({ label: 'Fires seen', value: '4', note: '3 new, down from 5 the week before' });
    expect(tiles[1].note).toBe('2 industrial left out');
    expect(tiles[2].note).toBe('2 aircraft, 1 engine');
    expect(tiles[5]).toEqual({ label: 'Top danger', value: 'Very high', note: '1 very high or worse' });
  });

  it('shows what a summary cost, but not for one written without a model', () => {
    expect(costLine({ model: 'openai/gpt-oss-120b', inputTokens: 1200, outputTokens: 340, attempts: 1 })).toBe(
      '1,540 tokens (1,200 in, 340 out), 1 try',
    );
    expect(costLine({ model: 'none', inputTokens: null, outputTokens: null, attempts: 0 })).toBeNull();
  });
});
