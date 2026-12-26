import { matchNames, sureMatch, type KnownName } from '../nameMatch';
import type { ReadAnswer } from '../scan/answers';

/**
 * Whether Unisdek saves a script of a pile by itself, or keeps it for the teacher to check.
 * It saves only when every answer was read clearly and the name on the script clearly matches
 * one student of the pile's class. Pure, so tools/test/pile_test.ts can check it.
 */
export type PileDecision =
  | { save: true; name: string }
  | {
      save: false;
      /** Why the teacher must look at it; null when it is only waiting for her Save. */
      note: string | null;
      /** The student Unisdek matched, if any, to fill in the form. */
      name: string | null;
    };

export function decide(opts: {
  answers: ReadAnswer[];
  /** The name as read from the script. */
  nameRead?: string | null;
  /** Students Unisdek knows (class lists and names saved before). */
  known: KnownName[];
  classId: number;
  autoSave: boolean;
}): PileDecision {
  const inClass = opts.known.filter((k) => k.classId === opts.classId);
  const read = opts.nameRead?.trim() ?? '';
  const sure = read ? sureMatch(matchNames(read, inClass)) : null;
  const name = sure?.name ?? null;

  const unsure = opts.answers.filter((a) => a.unsure || a.chosen === null).length;
  if (opts.answers.length === 0) return { save: false, note: 'Unisdek found no answers on this script.', name };
  if (unsure > 0) return { save: false, note: `${unsure} ${unsure === 1 ? 'answer' : 'answers'} to check.`, name };
  if (!opts.autoSave) return { save: false, note: null, name };
  if (!read) return { save: false, note: 'Unisdek could not read the name.', name: null };
  if (!sure) {
    return {
      save: false,
      note:
        inClass.length === 0
          ? `The name reads "${read}". Add this class's list of names, and Unisdek can fill in names by itself.`
          : `The name reads "${read}". Pick the student.`,
      name: null,
    };
  }
  return { save: true, name: sure.name };
}
