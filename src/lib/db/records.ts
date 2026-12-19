import type { SQLiteDatabase } from 'expo-sqlite';
import type { ExamOption, RecordRow, Result } from '../progress';

/** The exam record (comparing exams, a student's scores over time): the queries. See src/lib/progress.ts. */

/** Every exam with saved scores, with when it was written, its subjects and classes. */
export async function examOptions(db: SQLiteDatabase): Promise<ExamOption[]> {
  const rows = await db.getAllAsync<{ exam_id: number; title: string; last_day: string; subjects: string; class_ids: string }>(
    `SELECT e.id AS exam_id, e.title, max(s.written_on) AS last_day,
            json_group_array(DISTINCT s.subject) AS subjects, json_group_array(DISTINCT s.class_id) AS class_ids
       FROM exams e JOIN saved_scripts s ON s.exam_id = e.id
      GROUP BY e.id
      ORDER BY last_day DESC, e.id DESC`,
  );
  return rows.map((r) => ({
    examId: r.exam_id,
    title: r.title,
    when: r.last_day,
    subjects: JSON.parse(r.subjects) as string[],
    classIds: JSON.parse(r.class_ids) as number[],
  }));
}

/** One exam's results, as percentages; one class's only when classId is given. */
export async function examResults(db: SQLiteDatabase, examId: number, classId: number | null = null): Promise<Result[]> {
  const rows = await db.getAllAsync<{ id: number; student_name: string; class_id: number; class_name: string; score: number; max_score: number }>(
    `SELECT s.id, s.student_name, s.class_id, c.name AS class_name, s.score, s.max_score
       FROM saved_scripts s JOIN classes c ON c.id = s.class_id
      WHERE s.exam_id = ? AND (? IS NULL OR s.class_id = ?)`,
    examId,
    classId,
    classId,
  );
  return rows.map((r) => ({
    scriptId: r.id,
    name: r.student_name,
    classId: r.class_id,
    className: r.class_name,
    percent: r.max_score > 0 ? Math.round((1000 * r.score) / r.max_score) / 10 : null,
  }));
}

/** Every saved score, for finding one student's record. */
export async function allScores(db: SQLiteDatabase): Promise<(RecordRow & { studentName: string })[]> {
  const rows = await db.getAllAsync<{
    id: number;
    exam_id: number;
    title: string;
    student_name: string;
    class_name: string;
    subject: string;
    written_on: string;
    score: number;
    max_score: number;
  }>(
    `SELECT s.id, s.exam_id, e.title, s.student_name, c.name AS class_name, s.subject, s.written_on, s.score, s.max_score
       FROM saved_scripts s JOIN exams e ON e.id = s.exam_id JOIN classes c ON c.id = s.class_id`,
  );
  return rows.map((r) => ({
    scriptId: r.id,
    examId: r.exam_id,
    examTitle: r.title,
    studentName: r.student_name,
    className: r.class_name,
    subject: r.subject,
    writtenOn: r.written_on,
    score: r.score,
    maxScore: r.max_score,
    percent: r.max_score > 0 ? Math.round((1000 * r.score) / r.max_score) / 10 : null,
  }));
}
