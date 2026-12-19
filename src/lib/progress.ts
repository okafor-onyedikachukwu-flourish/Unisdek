import { matchNames, nameScore, nameTokens, sureMatch } from './nameMatch';

/**
 * The exam record: comparing two exams (who improved, who dropped) and one student's scores
 * across every exam. Students are matched by name; word order and small spelling differences
 * don't matter. Pure, so tools/test/progress_test.ts can check it.
 */

export type Result = {
  scriptId: number;
  name: string;
  classId: number;
  className: string;
  /** Percentage of the exam's marks; null when the exam had no marks. */
  percent: number | null;
};

export type Pair = { name: string; before: Result; after: Result; change: number | null };

export type Comparison = {
  /** Students in both exams, most improved first. */
  pairs: Pair[];
  improved: Pair[];
  /** Most dropped first. */
  dropped: Pair[];
  same: Pair[];
  onlyBefore: Result[];
  onlyAfter: Result[];
  /** Over every script of each exam. */
  averageBefore: number | null;
  averageAfter: number | null;
  /** Over the students in both exams only: the fairer comparison. */
  pairedBefore: number | null;
  pairedAfter: number | null;
  passedBefore: number;
  passedAfter: number;
};

/** A change of this many percentage points or more counts as improved (or dropped). */
export const CHANGE = 5;

/** The same name, whatever the word order, spacing or capitals. */
export const nameKey = (name: string) => [...nameTokens(name)].sort().join(' ');

/** True when two names are the same student (as sure as the name matching gets). */
export function sameStudent(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b) || nameScore(a, b) >= 0.93;
}

const average = (xs: (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length === 0 ? null : Math.round((10 * v.reduce((s, x) => s + x, 0)) / v.length) / 10;
};

export function compareResults(before: Result[], after: Result[], passMark: number): Comparison {
  const leftBefore = new Set(before.map((_, i) => i));
  const pairs: Pair[] = [];
  const unmatched: Result[] = [];

  // 1. The same name (in any word order); the same class first when a name appears twice.
  for (const a of after) {
    const key = nameKey(a.name);
    const candidates = [...leftBefore].filter((i) => nameKey(before[i].name) === key);
    const pick = candidates.find((i) => before[i].classId === a.classId) ?? candidates[0];
    if (pick === undefined) {
      unmatched.push(a);
      continue;
    }
    leftBefore.delete(pick);
    pairs.push(pair(before[pick], a));
  }
  // 2. Names spelt a little differently ("Chidi Okeke" / "Chidi Okeeke"): only clear matches.
  const onlyAfter: Result[] = [];
  for (const a of unmatched) {
    const pool = [...leftBefore];
    const sure = sureMatch(matchNames(a.name, pool.map((i) => ({ name: before[i].name, classId: i })), 3));
    if (sure && sure.score >= 0.9) {
      leftBefore.delete(sure.classId);
      pairs.push(pair(before[sure.classId], a));
    } else {
      onlyAfter.push(a);
    }
  }

  pairs.sort((x, y) => (y.change ?? -Infinity) - (x.change ?? -Infinity) || x.name.localeCompare(y.name));
  const passed = (rs: Result[]) => rs.filter((r) => r.percent !== null && r.percent >= passMark).length;
  return {
    pairs,
    improved: pairs.filter((p) => p.change !== null && p.change >= CHANGE),
    dropped: pairs.filter((p) => p.change !== null && p.change <= -CHANGE).reverse(),
    same: pairs.filter((p) => p.change === null || Math.abs(p.change) < CHANGE),
    onlyBefore: [...leftBefore].map((i) => before[i]).sort((x, y) => x.name.localeCompare(y.name)),
    onlyAfter: onlyAfter.sort((x, y) => x.name.localeCompare(y.name)),
    averageBefore: average(before.map((r) => r.percent)),
    averageAfter: average(after.map((r) => r.percent)),
    pairedBefore: average(pairs.map((p) => p.before.percent)),
    pairedAfter: average(pairs.map((p) => p.after.percent)),
    passedBefore: passed(before),
    passedAfter: passed(after),
  };
}

function pair(before: Result, after: Result): Pair {
  const change = before.percent !== null && after.percent !== null ? Math.round(10 * (after.percent - before.percent)) / 10 : null;
  return { name: after.name, before, after, change };
}

/** "+12", "−8", "0": a change in percentage points, for the teacher. */
export function formatChange(change: number | null): string {
  if (change === null) return '–';
  const v = Math.round(change);
  return v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0';
}

export type ExamOption = {
  examId: number;
  title: string;
  /** The last day one of its scripts was written (or saved), for ordering. */
  when: string;
  subjects: string[];
  classIds: number[];
};

/**
 * The two exams to compare when the teacher hasn't picked: the latest exam, and the latest one
 * before it that shares a subject (else a class, else any).
 */
export function defaultPair(exams: ExamOption[], afterId?: number): { before: number; after: number } | null {
  const ordered = [...exams].sort((a, b) => b.when.localeCompare(a.when) || b.examId - a.examId);
  const after = ordered.find((e) => e.examId === afterId) ?? ordered[0];
  if (!after) return null;
  const earlier = ordered.filter((e) => e.examId !== after.examId && e.when <= after.when);
  const rest = earlier.length > 0 ? earlier : ordered.filter((e) => e.examId !== after.examId);
  const lower = (xs: string[]) => xs.map((x) => x.toLowerCase());
  const before =
    rest.find((e) => lower(e.subjects).some((s) => lower(after.subjects).includes(s))) ??
    rest.find((e) => e.classIds.some((c) => after.classIds.includes(c))) ??
    rest[0];
  return before ? { before: before.examId, after: after.examId } : null;
}

export type RecordRow = {
  scriptId: number;
  examId: number;
  examTitle: string;
  className: string;
  subject: string;
  writtenOn: string;
  score: number;
  maxScore: number;
  percent: number | null;
};

/** One student's scores across every exam, oldest first, with the change from the one before. */
export function studentRecord(name: string, rows: (RecordRow & { studentName: string })[]): (RecordRow & { change: number | null })[] {
  const mine = rows
    .filter((r) => sameStudent(name, r.studentName))
    .sort((a, b) => a.writtenOn.localeCompare(b.writtenOn) || a.scriptId - b.scriptId);
  return mine.map((r, i) => {
    const prev = i > 0 ? mine[i - 1].percent : null;
    const { studentName, ...row } = r;
    return { ...row, change: prev !== null && r.percent !== null ? Math.round(10 * (r.percent - prev)) / 10 : null };
  });
}
