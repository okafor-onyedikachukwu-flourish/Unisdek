import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import { readText } from '../../../modules/unidesc-text';
import {
  claimNext,
  geminiUnavailable,
  getPile,
  markPileSaved,
  pagesOf,
  pilePhotoNames,
  pileScriptExists,
  resumeInterrupted,
  setPilePhotos,
  storeRead,
  type Pile,
  type PileRead,
  type PileScript,
  type StoredPhoto,
} from '../db/piles';
import { AlreadySaved, knownNames, saveScript } from '../db/scripts';
import type { Settings } from '../db/settings';
import { friendlyError } from '../errors';
import { boxFields } from '../handwriting/parse';
import { askGemini, preparePage, readByOf, readHandwrittenScript } from '../handwriting/script';
import { handwrittenAnswers, omrAnswers, type ReadAnswer } from '../scan/answers';
import { deletePhoto, PILE_PREFIX, tidyPilePhotos, type PendingScript } from '../scan/pending';
import { loadPhoto, saveGrayJpeg } from '../scan/photo';
import { fieldsImage, READ_HINTS, readSheet, straighten } from '../scan/read';
import { decide } from './decide';

/**
 * The pile reader: reads the scripts of every pile in the background, one at a time, while the
 * teacher goes on photographing. Handwritten scripts with unclear answers then wait for Gemini,
 * which a second loop asks one at a time, so the phone never waits for the internet.
 * Everything it does is stored in the database, so nothing is lost if the app closes.
 */

let ctx: { db: SQLiteDatabase; settings: Settings } | null = null;
const listeners = new Set<() => void>();
let resumed: Promise<void> | null = null;
const startedAt = new Date().toISOString();
const loops = { phone: { busy: false, again: false }, gemini: { busy: false, again: false } };

/** Calls `listener` whenever a pile script changes; returns the function that stops it. */
export function watchPiles(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function pilesChanged() {
  for (const l of listeners) {
    try {
      l();
    } catch {
      // A screen that has gone away.
    }
  }
}

/** Starts (or wakes) the pile reader. Call it when the app opens and after each photo. */
export function kickPiles(db: SQLiteDatabase, settings: Settings) {
  ctx = { db, settings };
  resumed ??= (async () => {
    await resumeInterrupted(db, startedAt);
    tidyPilePhotos(await pilePhotoNames(db));
  })().catch(() => undefined);
  resumed.then(() => {
    void loop('phone', readNext);
    void loop('gemini', askNext);
  });
}

/** Runs `step` until it finds nothing to do; a kick during the run makes it look again. */
async function loop(name: keyof typeof loops, step: () => Promise<boolean>) {
  const l = loops[name];
  if (l.busy) {
    l.again = true;
    return;
  }
  l.busy = true;
  try {
    do {
      l.again = false;
      while (await step()) {
        pilesChanged();
        await new Promise((r) => setTimeout(r, 15)); // let the camera screen breathe
      }
    } while (l.again);
  } catch {
    // The database went away (a restore): the next kick starts again.
  } finally {
    l.busy = false;
    pilesChanged();
  }
}

/** Reads the next photographed script on the phone. False when there is none. */
async function readNext(): Promise<boolean> {
  const c = ctx;
  if (!c) return false;
  const item = await claimNext(c.db, 'new', 'reading');
  if (!item) return false;
  pilesChanged();
  const pile = await getPile(c.db, item.pileId);
  if (!pile) return true;
  try {
    const pages = pagesOf(item.photos);
    if (pages.length === 0 || !pages.every((p) => new File(p.uri).exists)) {
      await storeRead(c.db, item.id, 'check', { photos: item.photos, answers: null, note: 'The photo of this script is missing. Photograph it again.' });
    } else if (pile.sheetType === 'omr') {
      await readUnisdekSheet(c, pile, item);
    } else {
      await readHandwritten(c, pile, item);
    }
  } catch (e) {
    await storeRead(c.db, item.id, 'check', { photos: item.photos, answers: null, note: friendlyError(e) }).catch(() => undefined);
  }
  return true;
}

async function readUnisdekSheet(c: NonNullable<typeof ctx>, pile: Pile, item: PileScript) {
  const raw = pagesOf(item.photos)[0];
  const g = await loadPhoto(raw.uri);
  const read = readSheet(g, { questionCount: pile.questionCount, optionCount: pile.optionCount });
  if (!read.ok) {
    // The photo stays, so the teacher can see which script it was.
    await storeRead(c.db, item.id, 'check', { photos: item.photos, answers: null, note: READ_HINTS[read.reason] });
    return;
  }
  const page = straighten(g, read.toImage, 3);
  const pageName = `${PILE_PREFIX}${randomUUID()}.jpg`;
  await saveGrayJpeg(page, pageName, 70);
  let nameRead: string | undefined;
  try {
    const fields = fieldsImage(g, read.toImage);
    const fieldsUri = await saveGrayJpeg(fields.gray, `${PILE_PREFIX}fields-${randomUUID()}.jpg`, 85);
    try {
      const text = await readText(fieldsUri);
      if (text) nameRead = boxFields(text, fields.rows).name;
    } finally {
      deletePhoto(fieldsUri);
    }
  } catch {
    // Reading the name is a help, not a must.
  }
  const photos: StoredPhoto[] = [{ name: pageName, width: page.width, height: page.height }];
  await setPilePhotos(c.db, item.id, photos);
  deletePhoto(raw.uri);
  await finish(c, pile, item.id, { photos, answers: omrAnswers(read.answers, pile.questionCount), readBy: 'phone', nameRead });
}

async function readHandwritten(c: NonNullable<typeof ctx>, pile: Pile, item: PileScript) {
  // Reduce each page photo once; the reduced copies replace the photos taken.
  const photos: StoredPhoto[] = [];
  for (const [i, p] of item.photos.entries()) {
    if (p.ready) {
      photos.push(p);
      continue;
    }
    const uri = pagesOf([p])[0].uri;
    const prepared = await preparePage(uri, PILE_PREFIX);
    photos.push({ name: new File(prepared.uri).name, width: prepared.width, height: prepared.height, ready: true });
    await setPilePhotos(c.db, item.id, [...photos, ...item.photos.slice(i + 1)]);
    deletePhoto(uri);
  }
  const r = await readHandwrittenScript({
    examId: pile.examId,
    questionCount: pile.questionCount,
    optionCount: pile.optionCount,
    pages: pagesOf(photos),
    settings: c.settings,
    keepPhotos: true,
  });
  if (!r.ok) {
    await storeRead(c.db, item.id, 'check', { photos, answers: null, note: r.message });
    return;
  }
  const p = r.pending;
  const read: PileRead = { photos, answers: p.answers, phone: p.phone, readBy: 'phone', nameRead: p.fields?.name };
  if (p.gemini?.state === 'asking') {
    await storeRead(c.db, item.id, 'gemini', read);
    if (ctx) void loop('gemini', askNext);
    return;
  }
  await finish(c, pile, item.id, { ...read, geminiState: p.gemini?.state === 'off' ? 'off' : null });
}

/** Asks Gemini about the next script waiting for it. False when there is none. */
async function askNext(): Promise<boolean> {
  const c = ctx;
  if (!c) return false;
  const item = await claimNext(c.db, 'gemini', 'asking');
  if (!item) return false;
  pilesChanged();
  const pile = await getPile(c.db, item.pileId);
  if (!pile) return true;
  const read: PileRead = {
    photos: item.photos,
    answers: item.answers,
    phone: item.phone,
    readBy: item.readBy,
    nameRead: item.nameRead,
  };
  if (!c.settings.geminiOn || !item.phone) {
    await finish(c, pile, item.id, { ...read, geminiState: 'off' });
    return true;
  }
  try {
    const r = await askGemini(c.settings, pagesOf(item.photos), pile.questionCount, pile.optionCount);
    if (r.ok) {
      await finish(c, pile, item.id, {
        ...read,
        answers: handwrittenAnswers(item.phone, r.answers, pile.questionCount),
        readBy: readByOf(item.phone, r.answers),
        geminiState: 'used',
      });
    } else {
      await finish(c, pile, item.id, { ...read, geminiState: r.retryLater ? 'later' : 'failed' }, r.message);
      // No internet, Gemini busy or today's limit used up: don't make the others wait for it too.
      if (r.retryLater) await geminiUnavailable(c.db, r.message);
    }
  } catch (e) {
    await finish(c, pile, item.id, { ...read, geminiState: 'failed' }, friendlyError(e));
  }
  return true;
}

/**
 * The script has been read: save it when every answer is clear and the name clearly matches a
 * student of the pile's class (and the pile allows it); otherwise keep it for the teacher.
 */
async function finish(c: NonNullable<typeof ctx>, pile: Pile, itemId: number, read: PileRead, geminiMessage?: string) {
  if (!(await pileScriptExists(c.db, itemId))) {
    // Removed while it was being read: never save it, and drop its photos.
    for (const p of pagesOf(read.photos)) deletePhoto(p.uri);
    return;
  }
  const answers: ReadAnswer[] = read.answers ?? [];
  const known = await knownNames(c.db, pile.examId);
  const d = decide({ answers, nameRead: read.nameRead, known, classId: pile.classId, autoSave: pile.autoSave });
  if (d.save) {
    try {
      const saved = await saveScript(c.db, {
        examId: pile.examId,
        classId: pile.classId,
        studentName: d.name,
        subject: pile.subject,
        writtenOn: pile.writtenOn,
        sheetType: pile.sheetType,
        readBy: read.readBy ?? 'phone',
        teacherFixes: 0,
        answers: answers.map((a, i) => ({ q: i + 1, chosen: a.chosen ?? 'blank', source: a.source })),
      });
      await markPileSaved(c.db, itemId, { scriptId: saved.id, studentName: d.name, score: saved.score, maxScore: saved.maxScore });
      return;
    } catch (e) {
      const note =
        e instanceof AlreadySaved
          ? `${d.name} already has a saved score for this exam. Check whether this is a second copy.`
          : friendlyError(e);
      await storeRead(c.db, itemId, 'check', { ...read, studentName: d.name, note });
      return;
    }
  }
  const note = [geminiMessage ? `Gemini could not help: ${geminiMessage}` : null, d.note].filter(Boolean).join(' ') || null;
  await storeRead(c.db, itemId, 'check', { ...read, studentName: d.name, note });
}

/** A pile script, ready for the result screen. */
export function pendingFromPile(item: PileScript, pile: Pile): PendingScript {
  const answers = item.answers ?? [];
  const unclear = answers.some((a) => a.unsure || a.chosen === null);
  const g = item.geminiState;
  return {
    examId: pile.examId,
    sheetType: pile.sheetType,
    pages: pagesOf(item.photos),
    answers,
    phone: item.phone ?? undefined,
    readBy: item.readBy ?? 'phone',
    gemini:
      pile.sheetType !== 'handwritten' || (!unclear && g !== 'used')
        ? undefined
        : g === 'used'
          ? { state: 'used' }
          : g === 'later'
            ? { state: 'later', message: item.note ?? undefined }
            : g === 'failed'
              ? { state: 'failed', message: item.note ?? undefined }
              : { state: 'off' },
    fields: item.nameRead ? { name: item.nameRead } : undefined,
    pile: {
      pileId: pile.id,
      itemId: item.id,
      classId: pile.classId,
      subject: pile.subject,
      writtenOn: pile.writtenOn,
      studentName: item.studentName,
    },
  };
}
