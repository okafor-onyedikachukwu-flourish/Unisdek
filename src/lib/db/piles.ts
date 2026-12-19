import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { PhoneAnswer } from '../handwriting/parse';
import type { ReadAnswer } from '../scan/answers';
import { deletePhoto, PILE_PREFIX, scansDir, type ScriptPage } from '../scan/pending';
import { cleanName, transaction } from './index';

/**
 * Piles (batch scanning): the tables batches and batch_scripts (see schema.ts). The teacher
 * sets the class, subject and date once and photographs script after script; the pile reader
 * (src/lib/batch/reader.ts) reads them in the background.
 */

export type PileStatus = 'open' | 'new' | 'reading' | 'gemini' | 'asking' | 'check' | 'saved';
export type GeminiState = 'used' | 'off' | 'later' | 'failed';
/** A photo in the scans folder. `ready`: a handwritten page already reduced and ready to read. */
export type StoredPhoto = { name: string; width: number; height: number; ready?: boolean };

export type Pile = {
  id: number;
  examId: number;
  examTitle: string;
  questionCount: number;
  optionCount: 4 | 5;
  classId: number;
  className: string;
  subject: string;
  writtenOn: string;
  sheetType: 'omr' | 'handwritten';
  autoSave: boolean;
  createdAt: string;
};

export type PileCounts = {
  total: number;
  /** Photographed and not read yet (or being read). */
  reading: number;
  /** Waiting for Gemini. */
  gemini: number;
  check: number;
  saved: number;
};

export type PileScript = {
  id: number;
  pileId: number;
  /** 1 for the first script photographed in the pile, and so on. */
  number: number;
  status: PileStatus;
  photos: StoredPhoto[];
  answers: ReadAnswer[] | null;
  phone: PhoneAnswer[] | null;
  readBy: 'phone' | 'gemini' | 'both' | null;
  geminiState: GeminiState | null;
  nameRead: string | null;
  studentName: string | null;
  note: string | null;
  scriptId: number | null;
  score: number | null;
  maxScore: number | null;
};

const PILE_SELECT = `
  SELECT b.id, b.exam_id AS examId, e.title AS examTitle, e.question_count AS questionCount, e.option_count AS optionCount,
         b.class_id AS classId, c.name AS className, b.subject, b.written_on AS writtenOn, b.sheet_type AS sheetType,
         b.auto_save AS autoSave, b.created_at AS createdAt
    FROM batches b JOIN exams e ON e.id = b.exam_id JOIN classes c ON c.id = b.class_id`;

type PileRow = Omit<Pile, 'autoSave'> & { autoSave: number };
const toPile = (r: PileRow): Pile => ({ ...r, autoSave: r.autoSave === 1 });

export async function createPile(
  db: SQLiteDatabase,
  p: { examId: number; classId: number; subject: string; writtenOn: string; sheetType: 'omr' | 'handwritten'; autoSave: boolean },
): Promise<number> {
  const subject = cleanName(p.subject);
  if (!subject) throw new Error('Type the subject.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.writtenOn)) throw new Error('Choose the date.');
  const r = await db.runAsync(
    'INSERT INTO batches (exam_id, class_id, subject, written_on, sheet_type, auto_save) VALUES (?, ?, ?, ?, ?, ?)',
    p.examId,
    p.classId,
    subject,
    p.writtenOn,
    p.sheetType,
    p.autoSave ? 1 : 0,
  );
  return r.lastInsertRowId;
}

/**
 * Changes a pile's class, subject or date (and whether Unidesc saves by itself). The scripts
 * already saved from the pile change with it; returns how many did.
 */
export async function updatePile(
  db: SQLiteDatabase,
  pileId: number,
  p: { classId: number; subject: string; writtenOn: string; autoSave: boolean },
): Promise<number> {
  const subject = cleanName(p.subject);
  if (!subject) throw new Error('Type the subject.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.writtenOn)) throw new Error('Choose the date.');
  let changed = 0;
  try {
    await transaction(db, async () => {
      await db.runAsync(
        'UPDATE batches SET class_id = ?, subject = ?, written_on = ?, auto_save = ? WHERE id = ?',
        p.classId,
        subject,
        p.writtenOn,
        p.autoSave ? 1 : 0,
        pileId,
      );
      const r = await db.runAsync(
        `UPDATE saved_scripts SET class_id = ?, subject = ?, written_on = ?
          WHERE id IN (SELECT script_id FROM batch_scripts WHERE batch_id = ? AND script_id IS NOT NULL)`,
        p.classId,
        subject,
        p.writtenOn,
        pileId,
      );
      changed = r.changes;
    });
  } catch (e) {
    if (String(e).includes('UNIQUE')) {
      throw new Error('Some students of this pile already have a score in that class for this exam. Nothing was changed.');
    }
    throw e;
  }
  return changed;
}

export async function getPile(db: SQLiteDatabase, id: number): Promise<Pile | null> {
  const r = await db.getFirstAsync<PileRow>(`${PILE_SELECT} WHERE b.id = ?`, id);
  return r ? toPile(r) : null;
}

/** Piles not finished yet, newest first; only one exam's when examId is given. */
export async function listPiles(db: SQLiteDatabase, examId: number | null = null): Promise<(Pile & PileCounts)[]> {
  const piles = (await db.getAllAsync<PileRow>(`${PILE_SELECT} WHERE (? IS NULL OR b.exam_id = ?) ORDER BY b.created_at DESC, b.id DESC`, examId, examId)).map(toPile);
  const out: (Pile & PileCounts)[] = [];
  for (const p of piles) out.push({ ...p, ...(await pileCounts(db, p.id)) });
  return out;
}

export async function pileCounts(db: SQLiteDatabase, pileId: number): Promise<PileCounts> {
  const r = await db.getFirstAsync<PileCounts>(
    `SELECT count(*) AS total,
            coalesce(sum(status IN ('open', 'new', 'reading')), 0) AS reading,
            coalesce(sum(status IN ('gemini', 'asking')), 0) AS gemini,
            coalesce(sum(status = 'check'), 0) AS "check",
            coalesce(sum(status = 'saved'), 0) AS saved
       FROM batch_scripts WHERE batch_id = ?`,
    pileId,
  );
  return r ?? { total: 0, reading: 0, gemini: 0, check: 0, saved: 0 };
}

type ScriptRow = {
  id: number;
  batch_id: number;
  number: number;
  status: PileStatus;
  photos: string;
  answers: string | null;
  phone_answers: string | null;
  read_by: PileScript['readBy'];
  gemini_state: GeminiState | null;
  name_read: string | null;
  student_name: string | null;
  note: string | null;
  script_id: number | null;
  score: number | null;
  max_score: number | null;
};

const SCRIPT_SELECT = `
  SELECT s.id, s.batch_id, (SELECT count(*) FROM batch_scripts o WHERE o.batch_id = s.batch_id AND o.id <= s.id) AS number,
         s.status, s.photos, s.answers, s.phone_answers, s.read_by, s.gemini_state, s.name_read, s.student_name, s.note,
         s.script_id, s.score, s.max_score
    FROM batch_scripts s`;

function toScript(r: ScriptRow): PileScript {
  return {
    id: r.id,
    pileId: r.batch_id,
    number: r.number,
    status: r.status,
    photos: JSON.parse(r.photos) as StoredPhoto[],
    answers: r.answers ? (JSON.parse(r.answers) as ReadAnswer[]) : null,
    phone: r.phone_answers ? (JSON.parse(r.phone_answers) as PhoneAnswer[]) : null,
    readBy: r.read_by,
    geminiState: r.gemini_state,
    nameRead: r.name_read,
    studentName: r.student_name,
    note: r.note,
    scriptId: r.script_id,
    score: r.score,
    maxScore: r.max_score,
  };
}

export async function listPileScripts(db: SQLiteDatabase, pileId: number): Promise<PileScript[]> {
  return (await db.getAllAsync<ScriptRow>(`${SCRIPT_SELECT} WHERE s.batch_id = ? ORDER BY s.id`, pileId)).map(toScript);
}

export async function getPileScript(db: SQLiteDatabase, id: number): Promise<PileScript | null> {
  const r = await db.getFirstAsync<ScriptRow>(`${SCRIPT_SELECT} WHERE s.id = ?`, id);
  return r ? toScript(r) : null;
}

/** The next script of the pile for the teacher to check, after `afterId` (then from the start). */
export async function nextToCheck(db: SQLiteDatabase, pileId: number, afterId = 0): Promise<PileScript | null> {
  const r =
    (await db.getFirstAsync<ScriptRow>(
      `${SCRIPT_SELECT} WHERE s.batch_id = ? AND s.status = 'check' AND s.answers IS NOT NULL AND s.id > ? ORDER BY s.id LIMIT 1`,
      pileId,
      afterId,
    )) ??
    (await db.getFirstAsync<ScriptRow>(
      `${SCRIPT_SELECT} WHERE s.batch_id = ? AND s.status = 'check' AND s.answers IS NOT NULL AND s.id <> ? ORDER BY s.id LIMIT 1`,
      pileId,
      afterId,
    ));
  return r ? toScript(r) : null;
}

/** The URIs of a pile script's photos. */
export function pagesOf(photos: StoredPhoto[]): ScriptPage[] {
  const dir = scansDir();
  return photos.map((p) => ({ uri: new File(dir, p.name).uri, width: p.width, height: p.height }));
}

/**
 * Keeps a photo for a pile in the scans folder (camera and picker photos are moved out of the
 * cache; others are copied). Width and height may be 0 when unknown.
 */
export function keepPilePhoto(uri: string, width = 0, height = 0): StoredPhoto {
  const target = new File(scansDir(), `${PILE_PREFIX}${randomUUID()}.jpg`);
  const source = new File(uri);
  if (uri.startsWith(Paths.cache.uri)) source.moveSync(target);
  else source.copySync(target);
  return { name: target.name, width, height };
}

/** The newest pile script's id (0 when there is none). */
export async function lastPileScriptId(db: SQLiteDatabase): Promise<number> {
  return (await db.getFirstAsync<{ m: number }>('SELECT coalesce(max(id), 0) AS m FROM batch_scripts'))?.m ?? 0;
}

/** Adds a photographed script to a pile. `open`: a handwritten script that may get more pages. */
export async function addPileScript(db: SQLiteDatabase, pileId: number, photos: StoredPhoto[], status: 'open' | 'new'): Promise<number> {
  const r = await db.runAsync('INSERT INTO batch_scripts (batch_id, status, photos) VALUES (?, ?, ?)', pileId, status, JSON.stringify(photos));
  return r.lastInsertRowId;
}

/** Adds a page to the handwritten script still being photographed. False if it is no longer open. */
export async function addPilePage(db: SQLiteDatabase, itemId: number, photo: StoredPhoto): Promise<boolean> {
  const r = await db.runAsync(
    `UPDATE batch_scripts SET photos = json_insert(photos, '$[#]', json(?)) WHERE id = ? AND status = 'open'`,
    JSON.stringify(photo),
    itemId,
  );
  return r.changes > 0;
}

/** The handwritten script being photographed is complete: Unidesc can read it. */
export async function closeOpen(db: SQLiteDatabase, pileId: number) {
  await db.runAsync(`UPDATE batch_scripts SET status = 'new' WHERE batch_id = ? AND status = 'open'`, pileId);
}

/** The oldest script with status `from`, now marked `to` (so it is read once). */
export async function claimNext(db: SQLiteDatabase, from: 'new' | 'gemini', to: 'reading' | 'asking'): Promise<PileScript | null> {
  for (;;) {
    const r = await db.getFirstAsync<ScriptRow>(`${SCRIPT_SELECT} WHERE s.status = ? ORDER BY s.id LIMIT 1`, from);
    if (!r) return null;
    const u = await db.runAsync('UPDATE batch_scripts SET status = ? WHERE id = ? AND status = ?', to, r.id, from);
    if (u.changes > 0) return toScript({ ...r, status: to });
  }
}

/**
 * After the app closed in the middle of reading: scripts being read go back to the start, and a
 * handwritten script left open (from before `before`) is read as it is.
 */
export async function resumeInterrupted(db: SQLiteDatabase, before: string) {
  await db.runAsync(`UPDATE batch_scripts SET status = 'new' WHERE status = 'reading' OR (status = 'open' AND created_at < ?)`, before);
  await db.runAsync(`UPDATE batch_scripts SET status = 'gemini' WHERE status = 'asking'`);
}

export async function setPilePhotos(db: SQLiteDatabase, itemId: number, photos: StoredPhoto[]) {
  await db.runAsync('UPDATE batch_scripts SET photos = ? WHERE id = ?', JSON.stringify(photos), itemId);
}

export type PileRead = {
  photos: StoredPhoto[];
  answers: ReadAnswer[] | null;
  phone?: PhoneAnswer[] | null;
  readBy?: PileScript['readBy'];
  geminiState?: GeminiState | null;
  nameRead?: string | null;
  studentName?: string | null;
  note?: string | null;
};

/** Stores what was read, with the script's next status: waiting for Gemini, or for the teacher. */
export async function storeRead(db: SQLiteDatabase, itemId: number, status: 'gemini' | 'check', r: PileRead) {
  await db.runAsync(
    `UPDATE batch_scripts
        SET status = ?, photos = ?, answers = ?, phone_answers = ?, read_by = ?, gemini_state = ?,
            name_read = ?, student_name = ?, note = ?
      WHERE id = ?`,
    status,
    JSON.stringify(r.photos),
    r.answers ? JSON.stringify(r.answers) : null,
    r.phone ? JSON.stringify(r.phone) : null,
    r.readBy ?? null,
    r.geminiState ?? null,
    r.nameRead ?? null,
    r.studentName ?? null,
    r.note ?? null,
    itemId,
  );
}

/** Gemini can't be reached now: every script waiting for it goes to the teacher, with the reason. */
export async function geminiUnavailable(db: SQLiteDatabase, message: string) {
  await db.runAsync(`UPDATE batch_scripts SET status = 'check', gemini_state = 'later', note = ? WHERE status = 'gemini'`, `Gemini could not help: ${message}`);
}

/** False once the teacher has removed the script (or finished its pile). */
export async function pileScriptExists(db: SQLiteDatabase, itemId: number): Promise<boolean> {
  return (await db.getFirstAsync('SELECT 1 FROM batch_scripts WHERE id = ?', itemId)) !== null;
}

/** The script is saved: keep a line for the pile's list and delete its photos. */
export async function markPileSaved(
  db: SQLiteDatabase,
  itemId: number,
  s: { scriptId: number; studentName: string; score: number; maxScore: number },
) {
  const row = await db.getFirstAsync<{ photos: string }>('SELECT photos FROM batch_scripts WHERE id = ?', itemId);
  await db.runAsync(
    `UPDATE batch_scripts
        SET status = 'saved', script_id = ?, student_name = ?, score = ?, max_score = ?, photos = '[]',
            answers = NULL, phone_answers = NULL, note = NULL
      WHERE id = ?`,
    s.scriptId,
    cleanName(s.studentName),
    s.score,
    s.maxScore,
    itemId,
  );
  if (row) deletePhotos(JSON.parse(row.photos) as StoredPhoto[]);
}

/** Removes one script from its pile and deletes its photos. */
export async function removePileScript(db: SQLiteDatabase, itemId: number) {
  const row = await db.getFirstAsync<{ photos: string }>('SELECT photos FROM batch_scripts WHERE id = ?', itemId);
  await db.runAsync('DELETE FROM batch_scripts WHERE id = ?', itemId);
  if (row) deletePhotos(JSON.parse(row.photos) as StoredPhoto[]);
}

/** Finishes a pile: the scores saved stay saved; scripts not saved and all photos are deleted. */
export async function finishPile(db: SQLiteDatabase, pileId: number) {
  const rows = await db.getAllAsync<{ photos: string }>('SELECT photos FROM batch_scripts WHERE batch_id = ?', pileId);
  await db.runAsync('DELETE FROM batches WHERE id = ?', pileId);
  for (const r of rows) deletePhotos(JSON.parse(r.photos) as StoredPhoto[]);
}

/** File names of the photos piles still need. */
export async function pilePhotoNames(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ photos: string }>(`SELECT photos FROM batch_scripts WHERE photos <> '[]'`);
  return rows.flatMap((r) => (JSON.parse(r.photos) as StoredPhoto[]).map((p) => p.name));
}

/** Scripts of a pile that could not be read at all (no answers), after `afterId`. */
export async function unreadable(db: SQLiteDatabase, pileId: number, afterId: number): Promise<PileScript[]> {
  return (
    await db.getAllAsync<ScriptRow>(`${SCRIPT_SELECT} WHERE s.batch_id = ? AND s.status = 'check' AND s.answers IS NULL AND s.id > ? ORDER BY s.id`, pileId, afterId)
  ).map(toScript);
}

function deletePhotos(photos: StoredPhoto[]) {
  for (const p of pagesOf(photos)) deletePhoto(p.uri);
}
