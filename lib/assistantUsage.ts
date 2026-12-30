import { chatModel, estimateCostUsd } from '@/lib/assistant/config';

/**
 * How each answer of the assistants was produced, and what it cost. Pure, so the sums are easy to test; the admin page reads the rows.
 * An answer is "free" when no AI call was made for it: a quick answer from the database, or (later) one from the knowledge base.
 */

export const SOURCES = ['quick', 'knowledge', 'small', 'main'] as const;
export type Source = (typeof SOURCES)[number];

export const SOURCE_LABEL: Record<Source, string> = {
  quick: 'Quick answers (database, no AI)',
  knowledge: 'Knowledge base (no AI)',
  small: 'Cheaper model',
  main: 'Main model',
};
const FREE: Source[] = ['quick', 'knowledge'];

export interface UsageRow {
  source: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  createdAt: Date;
}

export interface UsageSummary {
  total: number;
  bySource: { source: Source; label: string; count: number; share: number; costUsd: number }[];
  /** What a main-model answer costs on average, from the answers in this period. */
  mainAvgUsd: number;
  freeCount: number;
  /** The share of all answers that cost nothing. */
  freeShare: number;
  /** What the free answers would have cost at the average main-model price. An estimate, not a bill. */
  savedUsd: number;
  spentUsd: number;
  days: { day: string; free: number; paid: number }[];
}

/** A row with no source was written before sources were kept, when every answer came from the model. */
export function sourceOf(row: Pick<UsageRow, 'source'>): Source {
  return (SOURCES as readonly string[]).includes(row.source ?? '') ? (row.source as Source) : 'main';
}

export function rowCostUsd(row: UsageRow): number {
  return estimateCostUsd(
    { inputTokens: row.inputTokens ?? 0, outputTokens: row.outputTokens ?? 0, cacheReadTokens: row.cacheReadTokens ?? 0, cacheWriteTokens: row.cacheWriteTokens ?? 0 },
    row.model ?? chatModel()
  );
}

export function summarizeUsage(rows: UsageRow[], now: Date, days = 14): UsageSummary {
  const total = rows.length;
  const acc = new Map<Source, { count: number; cost: number }>(SOURCES.map((s) => [s, { count: 0, cost: 0 }]));
  const perDay = new Map<string, { free: number; paid: number }>();
  for (let i = days - 1; i >= 0; i--) perDay.set(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10), { free: 0, paid: 0 });

  for (const row of rows) {
    const s = sourceOf(row);
    const a = acc.get(s)!;
    a.count++;
    a.cost += rowCostUsd(row);
    const d = perDay.get(row.createdAt.toISOString().slice(0, 10));
    if (d) FREE.includes(s) ? d.free++ : d.paid++;
  }

  const main = acc.get('main')!;
  const mainAvgUsd = main.count > 0 ? main.cost / main.count : 0;
  const freeCount = FREE.reduce((n, s) => n + acc.get(s)!.count, 0);
  const spentUsd = SOURCES.reduce((n, s) => n + acc.get(s)!.cost, 0);
  return {
    total,
    bySource: SOURCES.map((s) => ({ source: s, label: SOURCE_LABEL[s], count: acc.get(s)!.count, share: total > 0 ? acc.get(s)!.count / total : 0, costUsd: acc.get(s)!.cost })),
    mainAvgUsd,
    freeCount,
    freeShare: total > 0 ? freeCount / total : 0,
    savedUsd: freeCount * mainAvgUsd,
    spentUsd,
    days: [...perDay].map(([day, v]) => ({ day, ...v })),
  };
}
