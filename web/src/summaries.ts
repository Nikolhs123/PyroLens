import type { ResourceKind, SummaryFacts, SummaryKind, WeeklySummary } from './api';

/** "Weekly summary" or "Last 7 days". */
export function summaryKindLabel(kind: SummaryKind): string {
  return kind === 'weekly' ? 'Weekly summary' : 'Last 7 days';
}

/** Who wrote the text, said plainly: an AI model, or nobody because nothing happened. */
export function authorNote(summary: Pick<WeeklySummary, 'model'>): string {
  return summary.model === 'none'
    ? 'Nothing happened to put into words, so no AI model was used.'
    : `Written by an AI model (${summary.model}) from the numbers below, which PyroLens counted itself. A model can get things wrong: the numbers are the record.`;
}

const PLURAL: Record<ResourceKind, string> = {
  engine: 'engines',
  crew: 'crews',
  helicopter: 'helicopters',
  aircraft: 'aircraft',
  drone: 'drones',
};

/** { aircraft: 2, engine: 1 } → "2 aircraft, 1 engine". */
export function unitKinds(byKind: Partial<Record<ResourceKind, number>>): string {
  return (Object.entries(byKind) as [ResourceKind, number][])
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} ${n === 1 ? kind : PLURAL[kind]}`)
    .join(', ');
}

/** How the number of new fires compares with the period before: "up from 3", "down from 5", "same as before". */
export function comparedWithBefore(now: number, before: number): string {
  if (now === before) return 'same as the week before';
  return now > before ? `up from ${before} the week before` : `down from ${before} the week before`;
}

export interface FactTile {
  label: string;
  value: string;
  note?: string;
}

/** The headline numbers, for the grid under the text. */
export function factTiles(facts: SummaryFacts): FactTile[] {
  const { fires, response, reports, danger } = facts;
  const kinds = unitKinds(response.unitsSentByKind);
  return [
    { label: 'Fires seen', value: String(fires.seen), note: `${fires.new} new, ${comparedWithBefore(fires.new, fires.newPeriodBefore)}` },
    { label: 'Satellite pixels', value: String(fires.pixels), note: fires.industrialPixels > 0 ? `${fires.industrialPixels} industrial left out` : undefined },
    { label: 'Units sent', value: String(response.unitsSent), note: kinds || undefined },
    { label: 'Airspace', value: String(response.airspaceReservations), note: 'reservations' },
    { label: 'Reports', value: String(reports.received), note: reports.dismissed > 0 ? `${reports.dismissed} dismissed` : undefined },
    {
      label: 'Top danger',
      value: danger.highest ? capitalise(danger.highest) : '–',
      note: danger.firesVeryHighOrWorse > 0 ? `${danger.firesVeryHighOrWorse} very high or worse` : 'forecast',
    },
  ];
}

/** "1,156 tokens, 1 try" — what the summary cost, for the curious. Null for a summary written without a model. */
export function costLine(summary: Pick<WeeklySummary, 'model' | 'inputTokens' | 'outputTokens' | 'attempts'>): string | null {
  if (summary.model === 'none' || summary.inputTokens == null || summary.outputTokens == null) return null;
  const total = (summary.inputTokens + summary.outputTokens).toLocaleString('en-GB');
  return `${total} tokens (${summary.inputTokens.toLocaleString('en-GB')} in, ${summary.outputTokens.toLocaleString('en-GB')} out), ${summary.attempts} ${summary.attempts === 1 ? 'try' : 'tries'}`;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
