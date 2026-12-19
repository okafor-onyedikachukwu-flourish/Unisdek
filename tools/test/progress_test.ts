// Checks the exam record (src/lib/progress.ts): comparing two exams and one student's scores.
// Run: deno test --sloppy-imports tools/test/progress_test.ts
import { compareResults, defaultPair, formatChange, sameStudent, studentRecord, type Result } from "../../src/lib/progress.ts";

function eq<T>(a: T, b: T, m: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FAILED ${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}
let id = 0;
const r = (name: string, percent: number | null, classId = 1): Result => ({ scriptId: ++id, name, classId, className: `SS${classId}`, percent });

Deno.test("matches students by name, whatever the order, capitals or a small misspelling", () => {
  const before = [r("Ada Obi", 40), r("Chidi Okeke", 70), r("Emeka Nwosu", 55), r("Ngozi Eze", 80), r("Tolu Ade", 50)];
  const after = [r("obi ada", 72), r("Chidi Okeeke", 60), r("Emeka Nwosu", 57), r("Ngozi Eze", 81), r("Bisi Lawal", 66)];
  const c = compareResults(before, after, 50);
  eq(c.pairs.map((p) => `${p.name}:${p.change}`), ["obi ada:32", "Emeka Nwosu:2", "Ngozi Eze:1", "Chidi Okeeke:-10"], "pairs, most improved first");
  eq(c.improved.map((p) => p.name), ["obi ada"], "improved");
  eq(c.dropped.map((p) => p.name), ["Chidi Okeeke"], "dropped");
  eq(c.same.map((p) => p.name), ["Emeka Nwosu", "Ngozi Eze"], "same");
  eq(c.onlyBefore.map((x) => x.name), ["Tolu Ade"], "missing from the later exam");
  eq(c.onlyAfter.map((x) => x.name), ["Bisi Lawal"], "new in the later exam");
  eq([c.pairedBefore, c.pairedAfter], [61.3, 67.5], "averages of the same students");
  eq([c.averageBefore, c.averageAfter], [59, 67.2], "averages of everyone");
  eq([c.passedBefore, c.passedAfter], [4, 5], "passed");
});

Deno.test("two students with the same name in different classes are kept apart", () => {
  const before = [r("Ada Obi", 30, 1), r("Ada Obi", 90, 2)];
  const after = [r("Ada Obi", 85, 2), r("Ada Obi", 50, 1)];
  const c = compareResults(before, after, 50);
  eq(c.pairs.map((p) => `${p.after.classId}:${p.change}`).sort(), ["1:20", "2:-5"], "matched within the class");
});

Deno.test("different students are not matched", () => {
  const c = compareResults([r("Ada Obi", 40)], [r("Ada Okafor", 70)], 50);
  eq(c.pairs.length, 0, "no pair");
  eq(sameStudent("Ada Obi", "Obi Ada"), true, "order");
  eq(sameStudent("Ada Obi", "Ada Okafor"), false, "different surname");
});

Deno.test("change in points, for the teacher", () => {
  eq([formatChange(12.4), formatChange(-8), formatChange(0.2), formatChange(null)], ["+12", "−8", "0", "–"], "formats");
});

Deno.test("which two exams to compare by default", () => {
  const exams = [
    { examId: 1, title: "Maths 1st term", when: "2026-10-10", subjects: ["Mathematics"], classIds: [1] },
    { examId: 2, title: "English 1st term", when: "2026-10-12", subjects: ["English"], classIds: [1] },
    { examId: 3, title: "Maths 2nd term", when: "2027-02-01", subjects: ["mathematics"], classIds: [1] },
  ];
  eq(defaultPair(exams), { before: 1, after: 3 }, "the latest, and the earlier one of the same subject");
  eq(defaultPair(exams, 2), { before: 1, after: 2 }, "from a chosen exam: an earlier one sharing a class");
  eq(defaultPair(exams.slice(0, 1)), null, "one exam only");
});

Deno.test("a student's record, oldest first, with the change from the exam before", () => {
  const row = (scriptId: number, studentName: string, writtenOn: string, percent: number) => ({
    scriptId, studentName, writtenOn, percent, examId: scriptId, examTitle: `Exam ${scriptId}`, className: "SS1", subject: "Maths", score: percent, maxScore: 100,
  });
  const rows = [row(3, "Ada Obi", "2027-02-01", 70), row(1, "ada obi", "2026-10-10", 45), row(2, "Chidi Okeke", "2026-11-01", 90), row(4, "Obi Ada", "2026-12-01", 60)];
  const rec = studentRecord("Ada Obi", rows);
  eq(rec.map((x) => `${x.scriptId}:${x.change}`), ["1:null", "4:15", "3:10"], "record");
});
