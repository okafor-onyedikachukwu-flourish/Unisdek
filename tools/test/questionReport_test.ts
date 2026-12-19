// Checks the question-by-question report (src/lib/questionReport.ts) and its spreadsheet sheet.
// Run: deno test --sloppy-imports tools/test/questionReport_test.ts
import { buildReport, questionRows, questionSentence, spread, teachAgain, type CountRow } from "../../src/lib/questionReport.ts";

function assert(c: unknown, m: string) { if (!c) throw new Error("FAILED: " + m); }
function eq<T>(a: T, b: T, m: string) { assert(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); }

// 30 scripts, 5 questions, options A-D.
const key = [{ q: 1, option: "A" }, { q: 2, option: "B" }, { q: 3, option: "C" }, { q: 4, option: "D" }];
const rows: CountRow[] = [
  // Q1: 27 right
  { q: 1, chosen: "A", n: 27 }, { q: 1, chosen: "B", n: 2 }, { q: 1, chosen: "blank", n: 1 },
  // Q2: most of the class picked C (18), 9 right
  { q: 2, chosen: "B", n: 9 }, { q: 2, chosen: "C", n: 18 }, { q: 2, chosen: "D", n: 3 },
  // Q3: 12 right, 10 D, 8 A: wrong answers split, the right one leads
  { q: 3, chosen: "C", n: 12 }, { q: 3, chosen: "D", n: 10 }, { q: 3, chosen: "A", n: 8 },
  // Q4: 10 right, 11 A, 9 B: no answer has a majority
  { q: 4, chosen: "D", n: 10 }, { q: 4, chosen: "A", n: 11 }, { q: 4, chosen: "B", n: 9 },
  // Q5: no key yet, mostly B
  { q: 5, chosen: "B", n: 20 }, { q: 5, chosen: "several", n: 10 },
  // Out of range: ignored
  { q: 9, chosen: "A", n: 5 },
];
const lines = buildReport(5, key, rows);

Deno.test("counts, right and percent for every question", () => {
  eq(lines.map((l) => l.answered), [30, 30, 30, 30, 30], "answered");
  eq(lines.map((l) => l.right), [27, 9, 12, 10, 0], "right");
  eq(lines.map((l) => l.percentRight), [90, 30, 40, 33.3, null], "percent right");
  eq(lines.map((l) => l.level), ["good", "teach", "teach", "teach", "no-key"], "levels");
});

Deno.test("the sentence says what most of the class picked", () => {
  eq(questionSentence(lines[1]), "Most of the class picked C (18 of 30). The answer is B.", "Q2");
  eq(questionSentence(lines[0]), "Most got it right (A). 2 picked B.", "Q1");
  eq(questionSentence(lines[3]), "More picked A than any other answer (11 of 30). The answer is D.", "Q4");
  eq(questionSentence(lines[2]), "Most got it right (C). 10 picked D.", "Q3: right answer leads though under half");
  eq(questionSentence(lines[4]), "No key yet. Most picked B.", "Q5");
});

Deno.test("teach again: under half right, hardest first", () => {
  eq(teachAgain(lines).map((l) => l.q), [2, 4, 3], "order");
});

Deno.test("check the key when most chose the same wrong letter", () => {
  eq(lines.map((l) => l.checkKey), [false, true, false, false, false], "check key");
  const few = buildReport(1, [{ q: 1, option: "A" }], [{ q: 1, chosen: "B", n: 4 }]);
  assert(!few[0].checkKey, "not with fewer than 5 scripts");
  const blanks = buildReport(1, [{ q: 1, option: "A" }], [{ q: 1, chosen: "blank", n: 20 }, { q: 1, chosen: "A", n: 2 }]);
  assert(!blanks[0].checkKey, "not for blanks");
  eq(questionSentence(blanks[0]), "Most of the class left it blank (20 of 22). The answer is A.", "blank sentence");
});

Deno.test("a tie between the right answer and a wrong one counts as right", () => {
  const tie = buildReport(1, [{ q: 1, option: "C" }], [{ q: 1, chosen: "A", n: 5 }, { q: 1, chosen: "C", n: 5 }]);
  eq(tie[0].top, { chosen: "C", count: 5 }, "top");
  eq(tie[0].topWrong, { chosen: "A", count: 5 }, "top wrong");
});

Deno.test("everyone right, nobody answered", () => {
  const all = buildReport(2, [{ q: 1, option: "B" }, { q: 2, option: "A" }], [{ q: 1, chosen: "B", n: 12 }]);
  eq(questionSentence(all[0]), "Everyone got it right (B).", "all right");
  eq(all[1].level, "none", "no answers");
  eq(questionSentence(all[1]), "No answers saved yet.", "no answers sentence");
  eq(teachAgain(all).length, 0, "nothing to teach");
});

Deno.test("spread lists the exam's letters, then blank and several when chosen", () => {
  eq(spread(lines[0], 4).map((p) => `${p.label}:${p.count}${p.isKey ? "*" : ""}`), ["A:27*", "B:2", "C:0", "D:0", "Blank:1"], "Q1");
  eq(spread(lines[4], 5).map((p) => p.label), ["A", "B", "C", "D", "E", "More than one"], "Q5 with E");
});

Deno.test("the spreadsheet's Questions sheet", () => {
  const scripts = [
    { answers: new Map([[1, "A"], [2, "C"]]) },
    { answers: new Map([[1, "B"], [2, "C"]]) },
    { answers: new Map([[1, "A"], [2, "blank"]]) },
  ] as { answers: Map<number, "A" | "B" | "C" | "blank"> }[];
  const sheet = questionRows({ questionCount: 2, optionCount: 4 }, [{ q: 1, option: "A" }, { q: 2, option: "B" }], scripts);
  eq(sheet[0], ["Question", "Key", "Right", "Answered", "Percent right", "A", "B", "C", "D", "Blank", "More than one", "To do", "What the class did"], "header");
  eq(sheet[1], [1, "A", 2, 3, 66.7, 2, 1, 0, 0, 0, 0, "", "Most got it right (A). 1 picked B."], "Q1");
  eq(sheet[2], [2, "B", 0, 3, 0, 0, 0, 2, 0, 1, 0, "Teach again", "Most of the class picked C (2 of 3). The answer is B."], "Q2");
});
