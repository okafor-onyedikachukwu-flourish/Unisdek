import type { Chosen } from './db/scripts';

/**
 * The question-by-question report: for every question, what the class chose, how many got it
 * right, and a sentence the teacher can act on ("Most of the class picked C; the answer is B").
 * Pure, so tools/test/questionReport_test.ts can check it.
 */

/** How well the class did on a question. */
export type Level = 'teach' | 'some' | 'good' | 'no-key' | 'none';

export type QuestionLine = {
  q: number;
  /** The key's letter; null while the key has no answer for this question. */
  key: string | null;
  /** Scripts with an answer saved for this question. */
  answered: number;
  right: number;
  /** null when there is no key or nobody answered. */
  percentRight: number | null;
  /** How many chose each answer: letters, 'blank' and 'several'. */
  counts: Partial<Record<Chosen, number>>;
  /** The answer chosen most, right or wrong (ties go to the right answer, then A before B). */
  top: { chosen: Chosen; count: number } | null;
  /** The wrong answer chosen most. */
  topWrong: { chosen: Chosen; count: number } | null;
  level: Level;
  /** Most chose the same wrong letter: the key itself may be wrong. */
  checkKey: boolean;
};

/** Under this share right, a question is worth teaching again. */
export const TEACH_BELOW = 50;
/** From this share right, most of the class has it. */
export const GOOD_FROM = 75;

export type CountRow = { q: number; chosen: Chosen; n: number };

const ORDER: Chosen[] = ['A', 'B', 'C', 'D', 'E', 'blank', 'several'];

export function buildReport(questionCount: number, key: { q: number; option: string }[], rows: CountRow[]): QuestionLine[] {
  const keyByQ = new Map(key.map((k) => [k.q, k.option]));
  const byQ = new Map<number, Partial<Record<Chosen, number>>>();
  for (const r of rows) {
    if (r.q < 1 || r.q > questionCount || r.n <= 0) continue;
    const c = byQ.get(r.q) ?? {};
    c[r.chosen] = (c[r.chosen] ?? 0) + r.n;
    byQ.set(r.q, c);
  }
  return Array.from({ length: questionCount }, (_, i) => {
    const q = i + 1;
    const k = keyByQ.get(q) ?? null;
    const counts = byQ.get(q) ?? {};
    const answered = ORDER.reduce((s, c) => s + (counts[c] ?? 0), 0);
    const right = k ? (counts[k as Chosen] ?? 0) : 0;
    const percentRight = k && answered > 0 ? Math.round((1000 * right) / answered) / 10 : null;

    let top: QuestionLine['top'] = null;
    let topWrong: QuestionLine['topWrong'] = null;
    // The key first, so a tie between the right answer and a wrong one counts as right.
    for (const c of k ? [k as Chosen, ...ORDER.filter((x) => x !== k)] : ORDER) {
      const n = counts[c] ?? 0;
      if (n === 0) continue;
      if (!top || n > top.count) top = { chosen: c, count: n };
      if (c !== k && (!topWrong || n > topWrong.count)) topWrong = { chosen: c, count: n };
    }

    const level: Level =
      answered === 0 ? 'none' : percentRight === null ? 'no-key' : percentRight < TEACH_BELOW ? 'teach' : percentRight < GOOD_FROM ? 'some' : 'good';
    const checkKey = !!k && !!topWrong && isLetter(topWrong.chosen) && answered >= 5 && topWrong.count >= 0.6 * answered;
    return { q, key: k, answered, right, percentRight, counts, top, topWrong, level, checkKey };
  });
}

export const isLetter = (c: Chosen) => c.length === 1;

function what(c: Chosen): string {
  return c === 'blank' ? 'left it blank' : c === 'several' ? 'chose more than one' : `picked ${c}`;
}

/** One sentence about a question, for the teacher: what the class did, and the right answer. */
export function questionSentence(l: QuestionLine): string {
  if (l.answered === 0) return 'No answers saved yet.';
  if (!l.key) {
    return l.top ? `No key yet. Most ${what(l.top.chosen)}.` : 'No key yet.';
  }
  const answer = `The answer is ${l.key}.`;
  const top = l.top!;
  if (top.chosen === l.key) {
    if (l.right === l.answered) return `Everyone got it right (${l.key}).`;
    const wrong = l.topWrong ? ` ${l.topWrong.count} ${what(l.topWrong.chosen)}.` : '';
    return `Most got it right (${l.key}).${wrong}`;
  }
  // The answer chosen most is a wrong one.
  const lead = 2 * top.count > l.answered ? `Most of the class ${what(top.chosen)}` : `More ${what(top.chosen)} than any other answer`;
  return `${lead} (${top.count} of ${l.answered}). ${answer}`;
}

/** Questions to teach again, hardest first. */
export function teachAgain(lines: QuestionLine[]): QuestionLine[] {
  return lines
    .filter((l) => l.level === 'teach')
    .sort((a, b) => (a.percentRight ?? 0) - (b.percentRight ?? 0) || a.q - b.q);
}

/** Labels for the answers, in order, with how many chose each (only those someone chose, plus the key). */
export function spread(l: QuestionLine, optionCount: number): { chosen: Chosen; label: string; count: number; isKey: boolean }[] {
  const letters = ORDER.slice(0, optionCount);
  const out: { chosen: Chosen; label: string; count: number; isKey: boolean }[] = letters.map((c) => ({
    chosen: c,
    label: c,
    count: l.counts[c] ?? 0,
    isKey: c === l.key,
  }));
  // Letters beyond the exam's options can only come from a key change; show them if chosen.
  for (const c of ORDER.slice(optionCount, 5)) if (l.counts[c]) out.push({ chosen: c, label: c, count: l.counts[c]!, isKey: c === l.key });
  if (l.counts.blank) out.push({ chosen: 'blank', label: 'Blank', count: l.counts.blank, isKey: false });
  if (l.counts.several) out.push({ chosen: 'several', label: 'More than one', count: l.counts.several, isKey: false });
  return out;
}

/** The Questions sheet: one row per question with the key, how many got it right, and every choice. */
export function questionRows(
  exam: { questionCount: number; optionCount: number },
  key: { q: number; option: string }[],
  scripts: { answers: Map<number, Chosen> }[],
): (string | number)[][] {
  const counts = new Map<string, CountRow>();
  for (const s of scripts) {
    for (const [q, chosen] of s.answers) {
      const id = `${q}:${chosen}`;
      const row = counts.get(id) ?? { q, chosen, n: 0 };
      row.n++;
      counts.set(id, row);
    }
  }
  const lines = buildReport(exam.questionCount, key, [...counts.values()]);
  const letters = ['A', 'B', 'C', 'D', 'E'].slice(0, exam.optionCount) as Chosen[];
  return [
    ['Question', 'Key', 'Right', 'Answered', 'Percent right', ...letters, 'Blank', 'More than one', 'To do', 'What the class did'],
    ...lines.map((l) => [
      l.q,
      l.key ?? '',
      l.right,
      l.answered,
      l.percentRight ?? '',
      ...letters.map((c) => l.counts[c] ?? 0),
      l.counts.blank ?? 0,
      l.counts.several ?? 0,
      l.checkKey ? 'Check the key' : l.level === 'teach' ? 'Teach again' : '',
      questionSentence(l),
    ]),
  ];
}
