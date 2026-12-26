// Checks when Unisdek saves a pile script by itself (src/lib/batch/decide.ts).
// Run: deno test --sloppy-imports tools/test/pile_test.ts
import { decide } from "../../src/lib/batch/decide.ts";
import type { ReadAnswer } from "../../src/lib/scan/answers.ts";

function eq<T>(a: T, b: T, m: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FAILED ${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

const clear = (c: "A" | "B" | "C" | "D" | "blank"): ReadAnswer => ({ chosen: c, unsure: false, source: "omr" });
const unsure = (c: "A" | "B" | null): ReadAnswer => ({ chosen: c, unsure: true, source: "omr" });
const known = [
  { name: "Ada Obi", classId: 1 },
  { name: "Chidi Okeke", classId: 1 },
  { name: "Adaeze Obi", classId: 1 },
  { name: "Emeka Nwosu", classId: 2 },
];
const base = { known, classId: 1, autoSave: true };

Deno.test("saves when every answer is clear and the name clearly matches", () => {
  eq(decide({ ...base, answers: [clear("A"), clear("B"), clear("blank")], nameRead: "Chidi Okeke" }), { save: true, name: "Chidi Okeke" }, "exact");
  eq(decide({ ...base, answers: [clear("A")], nameRead: "chidi okeke " }), { save: true, name: "Chidi Okeke" }, "case and spaces");
  eq(decide({ ...base, answers: [clear("A")], nameRead: "Chldi Okeke" }), { save: true, name: "Chidi Okeke" }, "one letter misread");
});

Deno.test("keeps it for the teacher when an answer is unclear, with the name filled in", () => {
  eq(decide({ ...base, answers: [clear("A"), unsure("B"), unsure(null)], nameRead: "Chidi Okeke" }), { save: false, note: "2 answers to check.", name: "Chidi Okeke" }, "two unsure");
  eq(decide({ ...base, answers: [unsure(null)], nameRead: "" }), { save: false, note: "1 answer to check.", name: null }, "one unsure");
  eq(decide({ ...base, answers: [], nameRead: "Chidi Okeke" }), { save: false, note: "Unisdek found no answers on this script.", name: "Chidi Okeke" }, "no answers");
});

Deno.test("keeps it when the name is missing, unclear, or from another class", () => {
  eq(decide({ ...base, answers: [clear("A")], nameRead: null }), { save: false, note: "Unisdek could not read the name.", name: null }, "no name");
  eq(decide({ ...base, answers: [clear("A")], nameRead: "Emeka Nwosu" }), { save: false, note: 'The name reads "Emeka Nwosu". Pick the student.', name: null }, "other class");
  eq(decide({ ...base, answers: [clear("A")], nameRead: "Obi" }).save, false, "only a surname shared by two students");
  eq(
    decide({ ...base, classId: 3, answers: [clear("A")], nameRead: "Ngozi Eze" }),
    { save: false, note: `The name reads "Ngozi Eze". Add this class's list of names, and Unisdek can fill in names by itself.`, name: null },
    "no class list",
  );
});

Deno.test("with saving by itself turned off, everything waits for the teacher", () => {
  eq(decide({ ...base, autoSave: false, answers: [clear("A")], nameRead: "Chidi Okeke" }), { save: false, note: null, name: "Chidi Okeke" }, "off");
});
