import { prisma } from '@/lib/prisma';
import { createEmbedding } from '@/lib/ai/openai';

/**
 * The mentor's learned answers (KnowledgeEntry): written or approved by a human, found again by
 * meaning when a student asks something similar. The mentor never invents knowledge — an answer is
 * only ever here because a faculty member or counsellor put it here.
 */

/** Minimum cosine similarity for an entry to count as "about the same question". A starting value,
 * not a measured one — raise it if wrong answers get matched, lower it if obvious repeats miss.
 * `KNOWLEDGE_MIN_SCORE` overrides it without a code change. */
function minScore(): number {
  const raw = Number(process.env.KNOWLEDGE_MIN_SCORE);
  return Number.isFinite(raw) && raw > 0 && raw < 1 ? raw : 0.45;
}

const MAX_RESULTS = 3;
/** Entries are compared in the app, so cap how many are loaded — plenty for a human-curated set. */
const MAX_ENTRIES_SCANNED = 2000;

export interface KnowledgeMatch {
  id: string;
  question: string;
  answer: string;
  subject: string | null;
  kind: string;
  score: number;
}

function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => w.length > 2));
}

/** Fallback when embeddings aren't available: share of the query's words found in the entry.
 * Scaled down so a keyword-only match has to be quite strong to pass the same bar. */
function keywordScore(query: string, entry: string): number {
  const q = words(query);
  if (q.size === 0) return 0;
  const e = words(entry);
  let shared = 0;
  for (const w of q) if (e.has(w)) shared++;
  return (shared / q.size) * 0.8;
}

/** The learned entries that best match `query`, best first, only those above the similarity bar.
 * Counts a use for each returned entry, so the admin page can show which answers actually earn
 * their keep. */
export async function searchKnowledge(query: string): Promise<KnowledgeMatch[]> {
  const entries = await prisma.knowledgeEntry.findMany({ where: { active: true }, take: MAX_ENTRIES_SCANNED });
  if (entries.length === 0) return [];

  const queryVector = await createEmbedding(query);
  const bar = minScore();

  const scored = entries
    .map((e) => ({
      entry: e,
      score: queryVector && e.embedding.length === queryVector.length ? cosine(queryVector, e.embedding) : keywordScore(query, `${e.question} ${e.answer}`),
    }))
    .filter((s) => s.score >= bar)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS);

  if (scored.length > 0) {
    await prisma.knowledgeEntry
      .updateMany({ where: { id: { in: scored.map((s) => s.entry.id) } }, data: { useCount: { increment: 1 } } })
      .catch(() => undefined);
  }
  return scored.map(({ entry, score }) => ({
    id: entry.id,
    question: entry.question,
    answer: entry.answer,
    subject: entry.subject,
    kind: entry.kind,
    score: Math.round(score * 100) / 100,
  }));
}

export interface NewKnowledge {
  question: string;
  answer: string;
  subject?: string | null;
  kind?: 'doubt' | 'decision' | 'faq';
  sourceTicketId?: string | null;
}

/** Saves (or, for the same source ticket, updates) an entry, embedding the question. An embedding
 * that fails isn't fatal — the entry is saved and found by keyword overlap instead. */
export async function saveKnowledgeEntry(input: NewKnowledge): Promise<{ id: string }> {
  const question = input.question.trim();
  const embedding = (await createEmbedding(question)) ?? [];
  const data = {
    question,
    answer: input.answer.trim(),
    subject: input.subject?.trim() || null,
    kind: input.kind ?? 'doubt',
    embedding,
  };
  if (input.sourceTicketId) {
    return prisma.knowledgeEntry.upsert({
      where: { sourceTicketId: input.sourceTicketId },
      update: { ...data, active: true },
      create: { ...data, sourceTicketId: input.sourceTicketId },
      select: { id: true },
    });
  }
  return prisma.knowledgeEntry.create({ data, select: { id: true } });
}

/** A ticket's description as stored is "[Subject] question\n\n(Student is preparing for: X)" — the
 * context line and subject tag belong to that one student, not to the reusable question. */
export function questionFromTicketDescription(description: string): string {
  return description
    .replace(/\n+\(Student is preparing for:[^)]*\)\s*$/i, '')
    .replace(/^\[[^\]]{1,60}\]\s*/, '')
    .trim();
}

/** Edits an entry. If the question's wording changed, it is embedded again so lookups keep matching
 * what the entry now says. */
export async function updateKnowledgeEntry(
  id: string,
  patch: { question?: string; answer?: string; subject?: string | null; kind?: 'doubt' | 'decision' | 'faq'; active?: boolean }
): Promise<void> {
  const existing = await prisma.knowledgeEntry.findUnique({ where: { id }, select: { question: true } });
  if (!existing) throw new Error('Entry not found');
  const data: Record<string, unknown> = {};
  if (patch.answer !== undefined) data.answer = patch.answer.trim();
  if (patch.subject !== undefined) data.subject = patch.subject?.trim() || null;
  if (patch.kind !== undefined) data.kind = patch.kind;
  if (patch.active !== undefined) data.active = patch.active;
  if (patch.question !== undefined && patch.question.trim() !== existing.question) {
    data.question = patch.question.trim();
    data.embedding = (await createEmbedding(patch.question.trim())) ?? [];
  }
  await prisma.knowledgeEntry.update({ where: { id }, data });
}
