import re, sqlite3, sys
from pathlib import Path

# Runs the phone schema from src/lib/db/schema.ts through every rule. Run: python3 tools/test/phone_db_test.py
SCHEMA_TS = Path(__file__).resolve().parents[2] / "src/lib/db/schema.ts"
src = SCHEMA_TS.read_text()
part = lambda name: re.search(name + r" = `(.*?)`;", src, re.S).group(1)
BASE, EXAMS, BATCHES = part("const BASE"), part("const EXAMS"), part("const BATCHES")
SCHEMA = BASE + EXAMS + BATCHES + "\nPRAGMA user_version = 3;\n"
MIGRATE_1_TO_2 = re.search(r"MIGRATE_1_TO_2 = `(.*?)` \+ EXAMS", src, re.S).group(1) + EXAMS + "\nPRAGMA user_version = 2;\n"
MIGRATE_2_TO_3 = BATCHES + "\nPRAGMA user_version = 3;\n"
assert "SCHEMA = BASE + EXAMS + BATCHES" in src and "` + EXAMS + `" in src and "MIGRATE_2_TO_3 = BATCHES" in src
sql = SCHEMA
print("sqlite", sqlite3.sqlite_version)
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")
db.executescript(sql)
q = lambda s, *a: db.execute(s, a).fetchall()
assert q("PRAGMA user_version")[0][0] == 3
print("settings:", q("select key, length(value) from settings"))

def expect_fail(sql, *a, contains=""):
    try:
        db.execute(sql, a); db.commit()
    except sqlite3.Error as e:
        assert contains in str(e), str(e); print("  refused ok:", e); return
    raise AssertionError("should have failed: " + sql)

q("insert into classes(name) values ('SS2A'),('SS2B')")
expect_fail("insert into classes(name) values (' ss2a ')", contains="UNIQUE")
q("insert into exams(title, question_count, option_count) values ('First Term Exam',5,4)")
print("exam", q("select * from exams")[0])
q("insert into exam_classes values (1,1),(1,2)")
# key: Q1 A, Q2 B, Q3 C, Q4 D (2 marks), Q5 A
db.executemany("insert into answer_keys(exam_id, question_no, correct_option, marks) values (1,?,?,?)",
               [(1,'A',1),(2,'B',1),(3,'C',1),(4,'D',2),(5,'A',1)])
assert q("select total_marks from exams where id=1")[0][0] == 6
expect_fail("insert into answer_keys values (1,6,'A',1)", contains="beyond")
expect_fail("update answer_keys set correct_option='E' where exam_id=1 and question_no=1", contains="A to D")

# save a script: A, B, D, D, several  -> correct Q1,Q2,Q4 = 1+1+2 = 4
q("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,1,'Ada Obi','Mathematics','2026-12-01','omr','phone')")
db.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (1,?,?,?)",
               [(1,'A','omr'),(2,'B','omr'),(3,'D','omr'),(4,'D','omr'),(5,'several','omr')])
print("script 1:", q("select score, max_score from saved_scripts where id=1"))
assert q("select score, max_score from saved_scripts where id=1")[0] == (4.0, 6.0)
expect_fail("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,1,'ada obi','Mathematics','2026-12-01','omr','phone')", contains="UNIQUE")
expect_fail("insert into saved_answers(script_id, question_no, chosen, source) values (1,6,'A','omr')", contains="beyond")

# second script in SS2B: all A -> Q1, Q5 = 2
q("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,2,'Chidi Okeke','Maths','2026-12-02','handwritten','both')")
db.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (2,?,?,?)",
               [(i,'A','mlkit') for i in range(1,6)])
assert q("select score from saved_scripts where id=2")[0][0] == 2

# class not on the exam is refused
q("insert into classes(name) values ('JSS1A')")
expect_fail("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,3,'Bola','Maths','2026-12-02','omr','phone')", contains="FOREIGN KEY")

# fix key: Q3 should be D -> script 1 gains 1 (5), script 2 unchanged (2)
q("update answer_keys set correct_option='D' where exam_id=1 and question_no=3")
assert q("select score from saved_scripts order by id") == [(5.0,), (2.0,)], q("select score from saved_scripts")
# Q4 marks 2 -> 3: total 7, script1 = 6
q("update answer_keys set marks=3 where exam_id=1 and question_no=4")
assert q("select score, max_score from saved_scripts where id=1")[0] == (6.0, 7.0)
# teacher changes a saved answer: script 2 Q2 A -> B  => 3
q("update saved_answers set chosen='B', source='teacher' where script_id=2 and question_no=2")
assert q("select score from saved_scripts where id=2")[0][0] == 3
# remove Q5 from key: nobody gets it; total 6
q("delete from answer_keys where exam_id=1 and question_no=5")
assert q("select score, max_score from saved_scripts order by id") == [(6.0, 6.0), (2.0, 6.0)], q("select score, max_score from saved_scripts")
q("insert into answer_keys values (1,5,'A',1)")
assert q("select score, max_score from saved_scripts order by id") == [(6.0, 7.0), (3.0, 7.0)], q("select score, max_score from saved_scripts")

# shape locked once scores exist
expect_fail("update exams set question_count=10 where id=1", contains="cannot change")
# exam without scores: shrinking trims the key
q("insert into exams(title, question_count, option_count) values ('Test 1',4,5)")
q("insert into answer_keys values (2,1,'E',1),(2,2,'B',1),(2,3,'C',1),(2,4,'A',1)")
q("update exams set question_count=3, option_count=4 where id=2")
print("trimmed key:", q("select question_no, correct_option from answer_keys where exam_id=2"), q("select total_marks from exams where id=2"))
assert q("select total_marks from exams where id=2")[0][0] == 2

print("script_results:", q("select student_name, class_name, score, percent, position from script_results"))
print("exam_class_summary:", q("select * from exam_class_summary"))
print("question_summary:", q("select * from question_summary"))
q("insert into class_names(class_id, full_name) values (1,'Adaeze Nwosu'),(1,'Ada Obi')")
print("suggest 'ada':", q("select full_name from name_suggestions where class_id=1 and name_key like '%'||lower('ada')||'%' order by full_name limit 10"))

# scan queue json checks
q("insert into scan_queue(exam_id, sheet_type, photo_uris, phone_answers) values (1,'handwritten','[\"file:///a.jpg\"]','[{\"q\":1,\"chosen\":\"A\",\"clear\":true}]')")
expect_fail("insert into scan_queue(exam_id, sheet_type, photo_uris, phone_answers) values (1,'handwritten','not json','[]')", contains="CHECK")

# removing a class from the exam removes its saved scripts; deleting the class itself is refused while used
expect_fail("delete from classes where id=2", contains="FOREIGN KEY")
q("delete from exam_classes where exam_id=1 and class_id=2")
assert q("select count(*) from saved_scripts where class_id=2")[0][0] == 0
assert q("select count(*) from saved_answers where script_id=2")[0][0] == 0
# deleting the exam removes everything under it
q("delete from exams where id=1")
assert q("select count(*) from saved_scripts")[0][0] == 0 and q("select count(*) from answer_keys where exam_id=1")[0][0] == 0 and q("select count(*) from scan_queue")[0][0] == 0
print("integrity:", q("PRAGMA integrity_check"), "fk:", q("PRAGMA foreign_key_check"))
expect_fail("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (2,1,'Bad Date','Maths','2026-02-30','omr','phone')", contains="")
print("script_results columns:", [d[1] for d in db.execute("pragma table_info(script_results)").fetchall()][:8])

# Upgrade from the first test build (version 1): classes and settings stay, exam tables get the new shape.
import subprocess
old_ts = subprocess.run(["git", "show", "dc9494c:src/lib/db/schema.ts"], cwd=SCHEMA_TS.parents[3], capture_output=True, text=True, check=True).stdout
old = sqlite3.connect(":memory:"); old.execute("PRAGMA foreign_keys = ON")
old.executescript(re.search(r"SCHEMA_V1 = `(.*?)`;", old_ts, re.S).group(1))
old.execute("insert into classes(name) values ('JSS3A')"); old.execute("insert into class_names(class_id, full_name) values (1, 'Ada Obi')")
old.execute("update settings set value='Mrs Okafor' where key='pass_mark_percent'") if False else None
old.execute("insert into settings(key, value) values ('teacher_name', 'Mrs Okafor')")
device = old.execute("select value from settings where key='device_id'").fetchone()[0]
assert old.execute("PRAGMA user_version").fetchone()[0] == 1
old.executescript("BEGIN;" + MIGRATE_1_TO_2 + "COMMIT;")
assert old.execute("PRAGMA user_version").fetchone()[0] == 2
assert old.execute("select name from classes").fetchall() == [("JSS3A",)]
assert old.execute("select full_name from class_names").fetchall() == [("Ada Obi",)]
assert old.execute("select value from settings where key='device_id'").fetchone()[0] == device
cols = [r[1] for r in old.execute("pragma table_info(saved_scripts)").fetchall()]
assert "subject" in cols and "written_on" in cols, cols
assert "sheet_code" not in [r[1] for r in old.execute("pragma table_info(exams)").fetchall()]
old.execute("insert into exams(title, question_count, option_count) values ('After upgrade', 3, 4)")
old.execute("insert into exam_classes values (1, 1)")
old.executemany("insert into answer_keys values (1,?,?,1)", [(1, 'A'), (2, 'B'), (3, 'C')])
old.execute("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,1,'Ada Obi','English','2026-12-03','omr','phone')")
old.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (1,?,?,'omr')", [(1, 'A'), (2, 'C'), (3, 'C')])
assert old.execute("select score, max_score from saved_scripts").fetchone() == (2.0, 3.0)
assert old.execute("PRAGMA foreign_key_check").fetchall() == [] and old.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
print("upgrade from version 1: ok")
# Then version 2 -> 3 (piles): everything saved stays, the pile tables appear.
old.executescript("BEGIN;" + MIGRATE_2_TO_3 + "COMMIT;")
assert old.execute("PRAGMA user_version").fetchone()[0] == 3
assert old.execute("select score, max_score from saved_scripts").fetchone() == (2.0, 3.0)
assert {"batches", "batch_scripts"} <= {r[0] for r in old.execute("select name from sqlite_master where type='table'")}
fresh = sqlite3.connect(":memory:"); fresh.executescript(SCHEMA)
shape = lambda c: sorted(r for r in c.execute("select type, name, tbl_name, sql from sqlite_master where name not like 'sqlite_%'"))
assert shape(old) == shape(fresh), "an upgraded phone has exactly the tables of a new phone"
print("upgrade from version 2 to 3: ok")

# The answer-key upsert used by saveKeyChanges in src/lib/db/exams.ts.
UPSERT = """INSERT INTO answer_keys (exam_id, question_no, correct_option, marks) VALUES (?, ?, ?, ?)
           ON CONFLICT (exam_id, question_no) DO UPDATE SET correct_option = excluded.correct_option, marks = excluded.marks
           WHERE correct_option IS NOT excluded.correct_option OR marks IS NOT excluded.marks"""
k = sqlite3.connect(":memory:"); k.execute("PRAGMA foreign_keys = ON"); k.executescript(SCHEMA)
k.execute("insert into classes(name) values ('SS1A')")
k.execute("insert into exams(title, question_count, option_count) values ('Key test', 3, 4)"); k.execute("insert into exam_classes values (1,1)")
for q_, o_, m_ in [(1, 'A', 1), (2, 'B', 2), (3, 'C', 1)]: k.execute(UPSERT, (1, q_, o_, m_))
assert k.execute("select total_marks from exams").fetchone()[0] == 4
k.execute("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (1,1,'Ada','Maths','2026-12-01','omr','phone')")
k.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (1,?,?,'omr')", [(1, 'A'), (2, 'D'), (3, 'C')])
assert k.execute("select score from saved_scripts").fetchone()[0] == 2
k.execute(UPSERT, (1, 2, 'D', 2))       # key fixed: Q2 is D
assert k.execute("select score, max_score from saved_scripts").fetchone() == (4.0, 4.0)
k.execute(UPSERT, (1, 2, 'D', 3))       # Q2 now 3 marks
assert k.execute("select score, max_score from saved_scripts").fetchone() == (5.0, 5.0)
k.execute(UPSERT, (1, 2, 'D', 3))       # same again: no change
k.execute("DELETE FROM answer_keys WHERE exam_id = ? AND question_no = ?", (1, 3))
assert k.execute("select score, max_score from saved_scripts").fetchone() == (4.0, 4.0)
print("answer-key upsert and re-marking: ok")

# The statements used by saveScript, suggestNames and recentSubjects in src/lib/db/scripts.ts.
EXISTING = "SELECT id FROM saved_scripts WHERE exam_id = ? AND class_id = ? AND name_key = lower(trim(?))"
assert k.execute(EXISTING, (1, 1, "  ADA ")).fetchone() is not None, "finds Ada however it is typed"
assert k.execute(EXISTING, (1, 1, "Bola")).fetchone() is None
k.execute("insert into class_names(class_id, full_name) values (1,'Adaeze Nwosu'),(1,'Bola Ade'),(1,'Chidi Ada')")
SUGGEST = """SELECT full_name FROM name_suggestions
      WHERE class_id = ? AND name_key LIKE '%' || ? || '%'
      GROUP BY name_key ORDER BY instr(name_key, ?) , full_name COLLATE NOCASE LIMIT 6"""
got = [r[0] for r in k.execute(SUGGEST, (1, "ada", "ada")).fetchall()]
assert got[:2] == ["Ada", "Adaeze Nwosu"] and "Chidi Ada" in got and "Bola Ade" not in got, got
k.execute("insert into saved_scripts(exam_id, class_id, student_name, subject, written_on, sheet_type, read_by, saved_at) values (1,1,'Bola Ade','English','2026-12-01','omr','phone','2099-01-01T00:00:00.000Z')")
RECENT = "SELECT subject FROM saved_scripts GROUP BY lower(subject) ORDER BY max(saved_at) DESC LIMIT 8"
assert [r[0] for r in k.execute(RECENT).fetchall()] == ["English", "Maths"], k.execute(RECENT).fetchall()
print("save, duplicate check, name suggestions, recent subjects: ok")
# The statements used by the waiting list in src/lib/db/queue.ts.
import json
qsrc = open("src/lib/db/queue.ts").read()
INSERT = "INSERT INTO scan_queue (exam_id, sheet_type, photo_uris, phone_answers, last_error) VALUES (?, 'handwritten', ?, ?, ?)"
COUNT = "SELECT count(*) AS total, coalesce(sum(status IN ('waiting', 'sending')), 0) AS waiting FROM scan_queue"
READ = "UPDATE scan_queue SET status = 'read', gemini_answers = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?"
FAILED = "UPDATE scan_queue SET status = ?, attempts = attempts + 1, last_error = ? WHERE id = ?"
for stmt in (INSERT, COUNT, READ, FAILED):
    assert stmt in qsrc.replace("`", ""), "queue.ts statement changed: " + stmt[:40]
assert k.execute(COUNT).fetchone() == (0, 0)
pages = json.dumps([{"name": "a.jpg", "width": 1500, "height": 2000}])
phone = json.dumps([{"q": 1, "chosen": None, "clear": False, "why": "not-found"}])
a = k.execute(INSERT, (1, pages, phone, "No internet.")).lastrowid
b = k.execute(INSERT, (1, pages, phone, None)).lastrowid
assert k.execute(COUNT).fetchone() == (2, 2)
k.execute(READ, (json.dumps([{"q": 1, "chosen": "B"}]), a))
k.execute(FAILED, ("waiting", "Gemini is busy.", b))
assert k.execute(COUNT).fetchone() == (2, 1)
assert k.execute("select status, attempts, last_error from scan_queue where id=?", (b,)).fetchone() == ("waiting", 1, "Gemini is busy.")
k.execute(FAILED, ("failed", "Gemini could not read it.", b))
assert k.execute(COUNT).fetchone() == (2, 0)
k.execute("delete from exams where id = 1")
assert k.execute(COUNT).fetchone() == (0, 0), "deleting the exam empties its waiting list"
print("waiting list statements: ok")
# Reading accuracy and known names (src/lib/db/scripts.ts).
import re
ssrc = open("src/lib/db/scripts.ts").read()
acc_sql = re.search(r"readingAccuracy\(db: SQLiteDatabase\)[^`]*`([^`]*)`", ssrc).group(1)
names_sql = re.search(r"knownNames\(db: SQLiteDatabase, examId: number\)[^`]*`([^`]*)`", ssrc).group(1)
k.execute("insert into exams (id, title, question_count, option_count) values (90, 'Acc', 4, 4)")
k.execute("insert into classes (id, name) values (90, 'Acc class')")
k.execute("insert into class_names (class_id, full_name) values (90, 'Obi Ada')")
k.execute("insert into exam_classes (exam_id, class_id) values (90, 90)")
for q, o in [(1, 'A'), (2, 'B'), (3, 'C'), (4, 'D')]:
    k.execute("insert into answer_keys (exam_id, question_no, correct_option, marks) values (90, ?, ?, 1)", (q, o))
k.execute("insert into saved_scripts (id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by, teacher_fixes) values (900, 90, 90, 'Obi Ada', 'Maths', '2026-11-26', 'handwritten', 'both', 1)")
for q, c, src in [(1, 'A', 'mlkit'), (2, 'B', 'gemini'), (3, 'D', 'teacher'), (4, 'D', 'mlkit')]:
    k.execute("insert into saved_answers (script_id, question_no, chosen, source) values (900, ?, ?, ?)", (q, c, src))
rows = k.execute(acc_sql).fetchall()
assert ('handwritten', 1, 4, 1) in rows, rows
names = k.execute(names_sql, (90,)).fetchall()
assert sorted(names) == [('Obi Ada', 90)], names
print("reading accuracy and known names: ok")

# ---------------------------------------------------------------------
# Piles (src/lib/db/piles.ts): every statement run against the schema.
# ---------------------------------------------------------------------
import json
psrc = open("src/lib/db/piles.ts").read()
consts = {n: re.search(n + r" = `(.*?)`;", psrc, re.S).group(1) for n in ("PILE_SELECT", "SCRIPT_SELECT")}
def ts_sql(fn, nth=0):
    """The nth SQL string (quoted or template) inside function fn of piles.ts, with ${...} constants filled in."""
    body = re.search(r"function " + fn + r"\b.*?\n}\n", psrc, re.S).group(0)
    found = re.findall(r"`((?:[^`\\]|\\.)*)`|'((?:SELECT|INSERT|UPDATE|DELETE)[^']*)'", body)
    text = [a or b for a, b in found][nth]
    for n, v in consts.items(): text = text.replace("${" + n + "}", v)
    assert "${" not in text, text
    return text
p = sqlite3.connect(":memory:"); p.execute("PRAGMA foreign_keys = ON"); p.executescript(SCHEMA)
p.execute("insert into classes(id, name) values (1, 'SS2A'), (2, 'SS2B')")
p.execute("insert into class_names(class_id, full_name) values (1, 'Ada Obi')")
p.execute("insert into exams(id, title, question_count, option_count) values (1, 'Maths test', 3, 4)")
p.execute("insert into exam_classes values (1, 1)")
p.executemany("insert into answer_keys values (1,?,?,1)", [(1, 'A'), (2, 'B'), (3, 'C')])
ins_pile = ts_sql("createPile")
pile = p.execute(ins_pile, (1, 1, "Mathematics", "2026-12-19", "omr", 1)).lastrowid
try:
    p.execute(ins_pile, (1, 2, "Mathematics", "2026-12-19", "omr", 1)); raise AssertionError("class not in the exam")
except sqlite3.IntegrityError: pass
try:
    p.execute(ins_pile, (1, 1, "Maths", "19/12/2026", "omr", 1)); raise AssertionError("bad date")
except sqlite3.IntegrityError: pass
got = p.execute(ts_sql("getPile"), (pile,)).fetchone()
assert got[1:4] == (1, "Maths test", 3) and got[6] == "SS2A" and got[10] == 1, got
assert len(p.execute(ts_sql("listPiles"), (None, None)).fetchall()) == 1 and len(p.execute(ts_sql("listPiles"), (2, 2)).fetchall()) == 0
photo = lambda n: json.dumps([{"name": f"pile-{n}.jpg", "width": 1500, "height": 2000}])
add = ts_sql("addPileScript")
s1 = p.execute(add, (pile, "new", photo(1))).lastrowid
s2 = p.execute(add, (pile, "open", photo(2))).lastrowid
# Adding pages to the open script only.
page = json.dumps({"name": "pile-2b.jpg", "width": 1500, "height": 2000})
assert p.execute(ts_sql("addPilePage"), (page, s2)).rowcount == 1
assert p.execute(ts_sql("addPilePage"), (page, s1)).rowcount == 0, "a closed script gets no pages"
assert [x["name"] for x in json.loads(p.execute("select photos from batch_scripts where id=?", (s2,)).fetchone()[0])] == ["pile-2.jpg", "pile-2b.jpg"]
counts = p.execute(ts_sql("pileCounts"), (pile,)).fetchone()
assert counts == (2, 2, 0, 0, 0), counts
# Claiming: oldest first, open scripts wait until closed.
next_sql, claim_sql = ts_sql("claimNext", 0), ts_sql("claimNext", 1)
row = p.execute(next_sql, ("new",)).fetchone(); assert row[0] == s1 and row[2] == 1, row
assert p.execute(claim_sql, ("reading", s1, "new")).rowcount == 1
assert p.execute(claim_sql, ("reading", s1, "new")).rowcount == 0, "claimed once"
assert p.execute(next_sql, ("new",)).fetchone() is None, "the open script is not read yet"
p.execute(ts_sql("closeOpen"), (pile,))
assert p.execute(next_sql, ("new",)).fetchone()[0] == s2
# The app closed while reading: back to the start. An open script from before the start is read as it is.
s3 = p.execute(add, (pile, "open", photo(3))).lastrowid
p.execute("update batch_scripts set status='asking' where id=?", (s2,))
p.execute(ts_sql("resumeInterrupted", 0), ("9999-01-01T00:00:00.000Z",))
p.execute(ts_sql("resumeInterrupted", 1))
assert [r[0] for r in p.execute("select status from batch_scripts order by id")] == ["new", "gemini", "new"]
p.execute("update batch_scripts set status='open' where id=?", (s3,))
p.execute(ts_sql("resumeInterrupted", 0), ("2000-01-01T00:00:00.000Z",))
assert p.execute("select status from batch_scripts where id=?", (s3,)).fetchone()[0] == "open", "an open script of this run stays open"
# Storing what was read, and the next script to check.
store = ts_sql("storeRead")
answers = json.dumps([{"chosen": "A", "unsure": False, "source": "omr"}])
p.execute(store, ("check", photo(1), answers, None, "phone", None, "Ada Ob", "Ada Obi", "1 answer to check.", s1))
p.execute(store, ("check", photo(3), None, None, None, None, None, None, "Couldn't find the four black squares.", s3))
nxt = p.execute(ts_sql("nextToCheck", 0), (pile, 0)).fetchone(); assert nxt[0] == s1, "scripts without answers are not opened"
assert p.execute(ts_sql("nextToCheck", 0), (pile, s1)).fetchone() is None
assert p.execute(ts_sql("nextToCheck", 1), (pile, s1)).fetchone() is None, "not the same script again"
assert [r[0] for r in p.execute(ts_sql("unreadable"), (pile, 0))] == [s3]
assert p.execute(ts_sql("unreadable"), (pile, s3)).fetchall() == [], "only scripts after the camera opened"
# Gemini unavailable: every script waiting for it goes to the teacher.
p.execute(ts_sql("geminiUnavailable"), ("Gemini could not help: No internet.",))
assert p.execute("select status, gemini_state, note from batch_scripts where id=?", (s2,)).fetchone() == ("check", "later", "Gemini could not help: No internet.")
assert p.execute(ts_sql("pileCounts"), (pile,)).fetchone() == (3, 0, 0, 3, 0)
# Saving: the pile keeps a line pointing to the saved script.
p.execute("insert into saved_scripts(id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (50,1,1,'Ada Obi','Mathematics','2026-12-19','omr','phone')")
p.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (50,?,?,'omr')", [(1, 'A'), (2, 'B'), (3, 'D')])
p.execute(ts_sql("markPileSaved", 1), (50, "Ada Obi", 2.0, 3.0, s1))
row = p.execute("select status, photos, answers, script_id, student_name, score from batch_scripts where id=?", (s1,)).fetchone()
assert row == ("saved", "[]", None, 50, "Ada Obi", 2.0), row
assert [r[0] for r in p.execute(ts_sql("listPileScripts"), (pile,))] == [s1, s2, s3]
assert [r[2] for r in p.execute(ts_sql("listPileScripts"), (pile,))] == [1, 2, 3], "numbers in the order photographed"
assert sorted(json.loads(r[0])[0]["name"] for r in p.execute(ts_sql("pilePhotoNames"))) == ["pile-2.jpg", "pile-3.jpg"]
assert p.execute(ts_sql("pileScriptExists"), (s3,)).fetchone() is not None
p.execute(ts_sql("removePileScript", 1), (s3,))
assert p.execute(ts_sql("pileScriptExists"), (s3,)).fetchone() is None
assert p.execute(ts_sql("lastPileScriptId")).fetchone()[0] == s2
# Changing the pile's class, subject or date changes the scripts already saved from it.
p.execute("insert into exam_classes values (1, 2)")
upd_pile, upd_saved = ts_sql("updatePile", 0), ts_sql("updatePile", 1)
p.execute(upd_pile, (2, "Further Maths", "2026-12-18", 0, pile))
assert p.execute(upd_saved, (2, "Further Maths", "2026-12-18", pile)).rowcount == 1
assert p.execute("select class_id, subject, written_on from saved_scripts where id = 50").fetchone() == (2, "Further Maths", "2026-12-18")
assert p.execute("select class_id, subject, auto_save from batches where id = ?", (pile,)).fetchone() == (2, "Further Maths", 0)
p.execute("insert into saved_scripts(id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (60,1,1,'Ada Obi','Maths','2026-12-19','omr','phone')")
try:
    p.execute(upd_saved, (1, "Maths", "2026-12-19", pile)); raise AssertionError("same student twice in a class")
except sqlite3.IntegrityError as e: assert "UNIQUE" in str(e), e
p.execute("delete from saved_scripts where id = 60")
p.execute(upd_pile, (1, "Mathematics", "2026-12-19", 1, pile)); p.execute(upd_saved, (1, "Mathematics", "2026-12-19", pile))
# Deleting the saved script unlinks it; finishing the pile keeps saved scores.
p.execute("delete from saved_scripts where id = 50")
assert p.execute("select script_id from batch_scripts where id=?", (s1,)).fetchone()[0] is None
p.execute("insert into saved_scripts(id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (51,1,1,'Ada Obi','Mathematics','2026-12-19','omr','phone')")
p.execute(ts_sql("finishPile", 1), (pile,))
assert p.execute("select count(*) from batch_scripts").fetchone()[0] == 0 and p.execute("select count(*) from saved_scripts").fetchone()[0] == 1
# Deleting the exam (or taking the class off it) removes its piles.
pile2 = p.execute(ins_pile, (1, 1, "Mathematics", "2026-12-19", "handwritten", 0)).lastrowid
p.execute(add, (pile2, "new", photo(9)))
p.execute("delete from saved_scripts")
p.execute("delete from exam_classes where exam_id = 1 and class_id = 1")
assert p.execute("select count(*) from batches").fetchone()[0] == 0 and p.execute("select count(*) from batch_scripts").fetchone()[0] == 0
assert p.execute("PRAGMA foreign_key_check").fetchall() == []
print("piles: ok")

# The question-by-question report's queries (questionReportData in src/lib/db/scores.ts).
qsrc2 = open("src/lib/db/scores.ts").read()
body = re.search(r"export async function questionReportData.*?\n}\n", qsrc2, re.S).group(0)
key_sql, counts_sql, n_sql = re.findall(r"'(SELECT[^']*)'|`([^`]*)`", body)[0][0], re.findall(r"`([^`]*)`", body)[0], re.findall(r"'(SELECT count[^']*)'", body)[0]
r = sqlite3.connect(":memory:"); r.execute("PRAGMA foreign_keys = ON"); r.executescript(SCHEMA)
r.execute("insert into classes(id, name) values (1, 'SS1A'), (2, 'SS1B')")
r.execute("insert into exams(id, title, question_count, option_count) values (1, 'Test', 2, 4)")
r.executemany("insert into exam_classes values (1, ?)", [(1,), (2,)])
r.executemany("insert into answer_keys values (1,?,?,1)", [(1, 'A'), (2, 'B')])
for sid, cls, a1, a2 in [(1, 1, 'A', 'C'), (2, 1, 'B', 'C'), (3, 2, 'A', 'blank')]:
    r.execute("insert into saved_scripts(id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (?,1,?,?,'Maths','2026-12-19','omr','phone')", (sid, cls, f"Student {sid}"))
    r.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (?,?,?,'omr')", [(sid, 1, a1), (sid, 2, a2)])
assert r.execute(key_sql, (1,)).fetchall() == [(1, 'A'), (2, 'B')]
assert sorted(r.execute(counts_sql, (1, None, None)).fetchall()) == [(1, 'A', 2), (1, 'B', 1), (2, 'C', 2), (2, 'blank', 1)]
assert sorted(r.execute(counts_sql, (1, 1, 1)).fetchall()) == [(1, 'A', 1), (1, 'B', 1), (2, 'C', 2)]
assert r.execute(n_sql, (1, None, None)).fetchone()[0] == 3 and r.execute(n_sql, (1, 2, 2)).fetchone()[0] == 1
assert r.execute("select count(*) from saved_scripts").fetchone()[0] == 3
# Changing a saved script's class, subject and date (changeScriptDetails in scores.ts).
change_sql = re.search(r"export async function changeScriptDetails.*?runAsync\('([^']*)'", qsrc2, re.S).group(1)
r.execute(change_sql, (2, "Further Maths", "2026-12-18", 1))
assert r.execute("select class_id, subject, written_on from saved_scripts where id = 1").fetchone() == (2, "Further Maths", "2026-12-18")
r.execute("update saved_scripts set student_name = 'Student 3' where id = 2")
try:
    r.execute(change_sql, (2, "Maths", "2026-12-19", 2)); raise AssertionError("same student twice in a class")
except sqlite3.IntegrityError as e: assert "UNIQUE" in str(e)
print("question report queries, changing a saved script: ok")


# The exam record's queries (src/lib/db/records.ts).
rsrc = open("src/lib/db/records.ts").read()
rec_sqls = re.findall(r"`([^`]*)`", rsrc)
opt_sql = next(x for x in rec_sqls if "json_group_array" in x)
res_sql = next(x for x in rec_sqls if "s.exam_id = ? AND" in x)
all_sql = next(x for x in rec_sqls if "JOIN exams e ON e.id = s.exam_id JOIN classes" in x)
t = sqlite3.connect(":memory:"); t.execute("PRAGMA foreign_keys = ON"); t.executescript(SCHEMA)
t.execute("insert into classes(id, name) values (1, 'SS1A'), (2, 'SS1B')")
t.execute("insert into exams(id, title, question_count, option_count) values (1, 'Maths 1st term', 2, 4), (2, 'Maths 2nd term', 2, 4), (3, 'No scores', 2, 4)")
t.executemany("insert into exam_classes values (?, ?)", [(1, 1), (1, 2), (2, 1), (3, 1)])
t.executemany("insert into answer_keys values (?,?,?,1)", [(1, 1, 'A'), (1, 2, 'B'), (2, 1, 'A'), (2, 2, 'B')])
for sid, ex, cls, name, subj, day, a1, a2 in [(1, 1, 1, 'Ada Obi', 'Mathematics', '2026-10-10', 'A', 'C'), (2, 1, 2, 'Chidi Okeke', 'Mathematics', '2026-10-11', 'A', 'B'),
                                                (3, 2, 1, 'Ada Obi', 'Mathematics', '2027-02-01', 'A', 'B')]:
    t.execute("insert into saved_scripts(id, exam_id, class_id, student_name, subject, written_on, sheet_type, read_by) values (?,?,?,?,?,?,'omr','phone')", (sid, ex, cls, name, subj, day))
    t.executemany("insert into saved_answers(script_id, question_no, chosen, source) values (?,?,?,'omr')", [(sid, 1, a1), (sid, 2, a2)])
opts = t.execute(opt_sql).fetchall()
assert [(o[0], o[2]) for o in opts] == [(2, '2027-02-01'), (1, '2026-10-11')], opts
assert json.loads(opts[1][3]) == ["Mathematics"] and sorted(json.loads(opts[1][4])) == [1, 2], opts[1]
assert sorted(t.execute(res_sql, (1, None, None)).fetchall()) == [(1, 'Ada Obi', 1, 'SS1A', 1.0, 2.0), (2, 'Chidi Okeke', 2, 'SS1B', 2.0, 2.0)]
assert t.execute(res_sql, (1, 2, 2)).fetchall() == [(2, 'Chidi Okeke', 2, 'SS1B', 2.0, 2.0)]
assert len(t.execute(all_sql).fetchall()) == 3
print("exam record queries: ok")
print("ALL PHONE DB TESTS PASSED")
