import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { backupDatabaseAsync, deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { shareFile } from '../platform/share';
import { prepareDatabase } from './index';
import { writeSettings } from './settings';

/**
 * Backup and restore in the web version. The browser keeps the database in its own storage, so
 * a backup is the database exported as bytes, downloaded (or shared) as a .db file. The file is
 * the same kind the Android app makes: a backup from either restores into the other.
 */

/** Every SQLite file starts with these 16 bytes. */
const SQLITE_HEADER = 'SQLite format 3\u0000';
const NOT_A_BACKUP = "That file isn't a Unisdek backup. Pick the file that starts with unisdek-backup (or unidesc-backup or skora-backup, from before).";

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export async function backUp(db: SQLiteDatabase): Promise<void> {
  await writeSettings(db, { lastBackupAt: new Date().toISOString() });
  const bytes = await db.serializeAsync();
  const file = new File(Paths.cache, `unisdek-backup-${stamp()}.db`);
  if (file.exists) file.delete();
  file.writeSync(bytes);
  await shareFile(file, { mimeType: 'application/octet-stream', dialogTitle: 'Save your Unisdek backup' });
}

export type RestoreCheck = { file: File; bytes: Uint8Array; exams: number; scripts: number; classes: number };

export async function pickBackup(): Promise<RestoreCheck | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*' });
  if (res.canceled) return null;
  const file = new File(res.assets[0].uri);
  const bytes = await file.bytes();
  if (String.fromCharCode(...bytes.slice(0, 16)) !== SQLITE_HEADER) throw new Error(NOT_A_BACKUP);

  const picked = await deserializeDatabaseAsync(bytes);
  try {
    const tables = await picked.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('settings', 'classes', 'exams', 'saved_scripts')",
    );
    if (tables.length < 4) throw new Error(NOT_A_BACKUP);
    const count = async (table: string) => (await picked.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n ?? 0;
    return { file, bytes, exams: await count('exams'), scripts: await count('saved_scripts'), classes: await count('classes') };
  } finally {
    await picked.closeAsync();
  }
}

/** Replaces everything in this browser with the backup. Call only after the teacher has confirmed. */
export async function restore(db: SQLiteDatabase, backup: RestoreCheck): Promise<void> {
  const picked = await deserializeDatabaseAsync(backup.bytes);
  try {
    await backupDatabaseAsync({ sourceDatabase: picked, destDatabase: db });
  } finally {
    await picked.closeAsync();
  }
  // A backup from an older version of Unisdek is brought up to date here.
  await prepareDatabase(db);
}
