import type { SQLiteDatabase } from 'expo-sqlite';
import { MIGRATE_1_TO_2, MIGRATE_2_TO_3, SCHEMA } from './schema';

/** Unidesc's one database file, in the app's private SQLite folder. */
// The file keeps its first name (the app was called Skora): renaming it would lose every saved score.
export const DB_NAME = 'skora.db';

/** The newest schema version this build of the app knows. */
export const SCHEMA_VERSION = 3;

/**
 * Runs every time the database opens (SQLiteProvider onInit), and again after a restore.
 * Turns on foreign keys for this connection, then brings an older database up to date.
 */
export async function prepareDatabase(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error('This data comes from a newer version of Unidesc. Update the app, then try again.');
  }
  if (version === SCHEMA_VERSION) return;
  await db.withTransactionAsync(async () => {
    if (version === 0) {
      await db.execAsync(SCHEMA);
      return;
    }
    if (version === 1) await db.execAsync(MIGRATE_1_TO_2);
    if (version <= 2) await db.execAsync(MIGRATE_2_TO_3);
    // Later versions: if (version <= 3) await db.execAsync(MIGRATE_3_TO_4);
  });
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` in a database transaction, one at a time. The pile reader saves scripts in the
 * background while the teacher works, and SQLite can't start a transaction inside another.
 * Every transaction in the app goes through here.
 */
export function transaction(db: SQLiteDatabase, fn: () => Promise<void>): Promise<void> {
  const run = queue.then(() => db.withTransactionAsync(fn));
  queue = run.catch(() => undefined);
  return run;
}

/** Turns a typed name into the form Unidesc stores: trimmed, with single spaces. */
export function cleanName(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
