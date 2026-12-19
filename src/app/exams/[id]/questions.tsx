import { Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatTile, TileRow } from '../../../components/scores';
import { colors, radius, space } from '../../../components/theme';
import { Banner, Button, Card, Chip, EmptyState, ErrorView, LoadingView, Screen, SectionTitle } from '../../../components/ui';
import { getExam } from '../../../lib/db/exams';
import { questionReportData } from '../../../lib/db/scores';
import { friendlyError } from '../../../lib/errors';
import { buildReport, GOOD_FROM, questionSentence, spread, teachAgain, TEACH_BELOW, type QuestionLine } from '../../../lib/questionReport';
import { shareScores } from '../../../lib/scoresSheet';
import { useSettings } from '../../../lib/settings';
import { useLoad } from '../../../lib/useLoad';

/** Question by question: what the class chose for each question, and what to teach again. */
export default function QuestionReport() {
  const { id: idParam, classId: classParam } = useLocalSearchParams<{ id: string; classId?: string }>();
  const id = Number(idParam);
  const db = useSQLiteContext();
  const { settings } = useSettings();
  const [classId, setClassId] = useState<number | null>(classParam ? Number(classParam) : null);
  const [order, setOrder] = useState<'number' | 'hardest'>('number');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { data, loading, error, reload, refreshing, refresh } = useLoad(async () => {
    const exam = await getExam(db, id);
    if (!exam) throw new Error('This exam was deleted.');
    const d = await questionReportData(db, id, classId);
    return { exam, scripts: d.scripts, lines: buildReport(exam.questionCount, d.key, d.rows) };
  }, `${idParam}:${classId ?? 'all'}`);

  if (loading) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  const { exam, scripts, lines } = data!;
  const className = classId === null ? null : (exam.classes.find((c) => c.id === classId)?.name ?? null);

  async function share() {
    setBusy(true);
    setMessage(null);
    try {
      await shareScores(db, exam, classId, className, settings?.passMarkPercent ?? 50);
    } catch (e) {
      setMessage(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  const classChips =
    exam.classes.length > 1 ? (
      <View style={styles.chips}>
        <Chip label="All classes" selected={classId === null} onPress={() => setClassId(null)} />
        {exam.classes.map((c) => (
          <Chip key={c.id} label={c.name} selected={classId === c.id} onPress={() => setClassId(c.id)} />
        ))}
      </View>
    ) : null;

  if (scripts === 0) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Question by question' }} />
        {classChips}
        <EmptyState
          icon="list-outline"
          title="No scripts saved yet"
          text={`Save some of ${className ?? 'the class'}'s scripts. Unidesc then shows what they chose for every question.`}
        />
      </Screen>
    );
  }

  const teach = teachAgain(lines);
  const some = lines.filter((l) => l.level === 'some').length;
  const good = lines.filter((l) => l.level === 'good').length;
  const noKey = lines.filter((l) => l.key === null).length;
  const shown = order === 'number' ? lines : [...lines].sort((a, b) => (a.percentRight ?? 101) - (b.percentRight ?? 101) || a.q - b.q);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Stack.Screen options={{ title: 'Question by question' }} />
      {message ? <Banner tone="danger" icon="alert-circle" title={message} /> : null}
      {classChips}

      <Text style={[styles.muted, { marginBottom: space.sm }]}>
        {`${exam.title} · ${scripts} ${scripts === 1 ? 'script' : 'scripts'}${className ? ` from ${className}` : ''}`}
      </Text>
      <TileRow>
        <StatTile label="Teach again" value={String(teach.length)} note={`Under ${TEACH_BELOW}% right`} />
        <StatTile label="Some need help" value={String(some)} note={`${TEACH_BELOW}–${GOOD_FROM - 1}% right`} />
        <StatTile tone="success" label="Most got it" value={String(good)} note={`${GOOD_FROM}% or more`} />
      </TileRow>
      {noKey > 0 ? (
        <View style={{ marginTop: space.md }}>
          <Banner
            tone="warning"
            icon="key-outline"
            title={`${noKey} ${noKey === 1 ? 'question has' : 'questions have'} no answer in the key`}
            text="Their choices still show, but nobody can be marked right until you set the key."
          />
        </View>
      ) : null}

      <SectionTitle>Teach these again</SectionTitle>
      {teach.length === 0 ? (
        <Card>
          <Text style={styles.body}>{`No question had fewer than half right. Well done, ${className ?? 'class'}!`}</Text>
        </Card>
      ) : (
        <Card style={{ gap: space.md }}>
          <Text style={styles.muted}>Fewer than half got these right. Hardest first.</Text>
          {teach.map((l) => (
            <TeachRow key={l.q} l={l} />
          ))}
        </Card>
      )}

      <SectionTitle
        right={
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Toggle label="1, 2, 3…" on={order === 'number'} onPress={() => setOrder('number')} />
            <Toggle label="Hardest first" on={order === 'hardest'} onPress={() => setOrder('hardest')} />
          </View>
        }
      >
        Every question
      </SectionTitle>
      <View style={styles.legend}>
        <Dot color={colors.success} />
        <Text style={styles.small}>right answer</Text>
        <Dot color={colors.warning} />
        <Text style={styles.small}>wrong answer chosen most</Text>
        <Dot color={OTHER} />
        <Text style={styles.small}>other answers</Text>
      </View>
      <View style={styles.list}>
        {shown.map((l, i) => (
          <QuestionRow key={l.q} l={l} optionCount={exam.optionCount} first={i === 0} />
        ))}
      </View>

      <Button icon="grid-outline" title="Share as a spreadsheet" onPress={share} loading={busy} style={{ marginTop: space.xl }} />
      <Text style={[styles.muted, { textAlign: 'center', marginTop: space.sm }]}>
        The spreadsheet has a Questions sheet with every question&apos;s choices.
      </Text>
    </Screen>
  );
}

const OTHER = '#B9C4CF';

function TeachRow({ l }: { l: QuestionLine }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
      <View style={styles.qBox}>
        <Text style={styles.qText}>{`Q${l.q}`}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.strong}>{`${l.right} of ${l.answered} right`}</Text>
        <Text style={styles.muted}>{questionSentence(l)}</Text>
        {l.checkKey ? <Text style={[styles.muted, { color: colors.warning, fontWeight: '600' }]}>Most chose the same letter. Check the key is right.</Text> : null}
      </View>
    </View>
  );
}

function QuestionRow({ l, optionCount, first }: { l: QuestionLine; optionCount: number; first: boolean }) {
  const [open, setOpen] = useState(false);
  const parts = spread(l, optionCount);
  const color = (p: (typeof parts)[number]) =>
    p.isKey ? colors.success : l.topWrong && p.chosen === l.topWrong.chosen && l.level !== 'good' ? colors.warning : OTHER;
  const percentColor = l.level === 'teach' ? colors.warning : l.level === 'good' ? colors.success : colors.text;
  const percent = l.percentRight === null ? '–' : `${Math.round(l.percentRight)}%`;
  return (
    <Pressable
      onPress={() => setOpen((o) => !o)}
      accessibilityRole="button"
      accessibilityLabel={`Question ${l.q}. ${questionSentence(l)}`}
      style={[styles.row, !first && styles.rowLine]}
    >
      <View style={[styles.qBox, { backgroundColor: l.level === 'teach' ? colors.accentSoft : colors.primarySoft }]}>
        <Text style={[styles.qText, { color: l.level === 'teach' ? colors.accentText : colors.primary }]}>{l.q}</Text>
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={styles.bar}>
          {l.answered === 0 ? null : parts.filter((p) => p.count > 0).map((p) => <View key={p.chosen} style={{ flex: p.count, backgroundColor: color(p) }} />)}
        </View>
        <Text style={styles.small}>
          {parts.map((p, i) => (
            <Text key={p.chosen} style={p.isKey ? styles.keyText : undefined}>
              {`${i > 0 ? '  ' : ''}${p.label} ${p.count}${p.isKey ? ' ✓' : ''}`}
            </Text>
          ))}
        </Text>
        {open || l.level === 'teach' || l.checkKey ? <Text style={styles.muted}>{questionSentence(l)}</Text> : null}
        {l.checkKey ? <Text style={[styles.small, { color: colors.warning, fontWeight: '700' }]}>Check the key is right.</Text> : null}
      </View>
      <Text style={[styles.percent, { color: percentColor }]}>{percent}</Text>
    </Pressable>
  );
}

function Dot({ color }: { color: string }) {
  return <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />;
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.toggle, on && styles.toggleOn]}>
      <Text style={[styles.toggleText, on && { color: '#FFFFFF' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.md },
  body: { fontSize: 15, color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  small: { fontSize: 12, color: colors.muted },
  strong: { fontSize: 15, fontWeight: '700', color: colors.text },
  keyText: { color: colors.success, fontWeight: '800' },
  qBox: { width: 44, height: 40, borderRadius: radius.sm, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  qText: { fontSize: 14, fontWeight: '800', color: colors.accentText },
  toggle: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  toggleOn: { backgroundColor: colors.text, borderColor: colors.text },
  toggleText: { fontSize: 13, fontWeight: '700', color: colors.text },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: space.sm },
  list: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, paddingHorizontal: space.lg },
  rowLine: { borderTopWidth: 1, borderTopColor: '#E6EBF0' },
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: colors.border, gap: 2 },
  percent: { width: 48, textAlign: 'right', fontSize: 16, fontWeight: '800' },
});
