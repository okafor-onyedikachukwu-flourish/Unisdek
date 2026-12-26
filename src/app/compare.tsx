import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatTile, TileRow } from '../components/scores';
import { colors, radius, space } from '../components/theme';
import { Banner, Card, Chip, EmptyState, ErrorView, LoadingView, Screen, SectionTitle } from '../components/ui';
import { examOptions, examResults } from '../lib/db/records';
import { formatPercent } from '../lib/db/scores';
import { CHANGE, compareResults, defaultPair, formatChange, type Pair, type Result } from '../lib/progress';
import { formatDate } from '../lib/sheet/render';
import { useSettings } from '../lib/settings';
import { useLoad } from '../lib/useLoad';

/** The exam record: two exams side by side. Who improved, who dropped, who missed one. */
export default function Compare() {
  const params = useLocalSearchParams<{ before?: string; after?: string; classId?: string }>();
  const db = useSQLiteContext();
  const { settings } = useSettings();
  const passMark = settings?.passMarkPercent ?? 50;
  const [picked, setPicked] = useState<{ before: number; after: number } | null>(
    params.before && params.after ? { before: Number(params.before), after: Number(params.after) } : null,
  );
  const [classId, setClassId] = useState<number | null>(params.classId ? Number(params.classId) : null);
  const [showSame, setShowSame] = useState(false);

  const { data, loading, error, reload, refreshing, refresh } = useLoad(async () => {
    const exams = await examOptions(db);
    const pick = picked ?? defaultPair(exams, params.after ? Number(params.after) : undefined);
    if (!pick) return { exams, pick: null, before: [], after: [] };
    return { exams, pick, before: await examResults(db, pick.before), after: await examResults(db, pick.after) };
  }, `${picked?.before ?? ''}:${picked?.after ?? ''}`);

  if (loading) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  const { exams, pick } = data!;

  if (exams.length < 2 || !pick) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Compare exams' }} />
        <EmptyState
          icon="git-compare-outline"
          title="Two exams needed"
          text="Save scores for two exams (for example, this term's and next term's test in the same subject). Unisdek then shows who improved and who dropped."
        />
      </Screen>
    );
  }

  const beforeExam = exams.find((e) => e.examId === pick.before)!;
  const afterExam = exams.find((e) => e.examId === pick.after)!;
  // Classes in either exam; filter both by class only where it has scores.
  const classes = new Map<number, string>();
  for (const r of [...data!.before, ...data!.after]) classes.set(r.classId, r.className);
  const inClass = (rs: Result[]) => (classId === null ? rs : rs.filter((r) => r.classId === classId));
  const c = compareResults(inClass(data!.before), inClass(data!.after), passMark);
  const change = c.pairedBefore !== null && c.pairedAfter !== null ? c.pairedAfter - c.pairedBefore : null;

  const choose = (side: 'before' | 'after', examId: number) => {
    const next = { ...pick, [side]: examId };
    if (next.before === next.after) next[side === 'before' ? 'after' : 'before'] = pick[side];
    setPicked(next);
  };

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Stack.Screen options={{ title: 'Compare exams' }} />

      <SectionTitle>Earlier exam</SectionTitle>
      <ExamChips exams={exams} selected={pick.before} onPick={(id) => choose('before', id)} />
      <SectionTitle>Later exam</SectionTitle>
      <ExamChips exams={exams} selected={pick.after} onPick={(id) => choose('after', id)} />

      {classes.size > 1 ? (
        <View style={[styles.chips, { marginTop: space.lg }]}>
          <Chip label="All classes" selected={classId === null} onPress={() => setClassId(null)} />
          {[...classes].map(([id, name]) => (
            <Chip key={id} label={name} selected={classId === id} onPress={() => setClassId(id)} />
          ))}
        </View>
      ) : null}

      {beforeExam.when > afterExam.when ? (
        <View style={{ marginTop: space.md }}>
          <Banner tone="warning" icon="swap-vertical" title="The earlier exam was written after the later one" text="Swap them so the changes read the right way." />
        </View>
      ) : null}

      <SectionTitle>{c.pairs.length > 0 ? `The ${c.pairs.length} students in both` : 'Students in both'}</SectionTitle>
      {c.pairs.length === 0 ? (
        <Card>
          <Text style={styles.body}>No student has a score in both exams{classId !== null ? ' in this class' : ''}. Pick other exams or another class.</Text>
        </Card>
      ) : (
        <>
          <TileRow>
            <StatTile label="Average before" value={formatPercent(c.pairedBefore)} />
            <StatTile tone={change !== null && change >= 0 ? 'success' : 'plain'} label="Average now" value={formatPercent(c.pairedAfter)} note={change === null ? undefined : `${formatChange(change)} points`} />
          </TileRow>
          <View style={{ height: space.sm }} />
          <TileRow>
            <StatTile tone="success" label="Improved" value={String(c.improved.length)} note={`by ${CHANGE} points or more`} />
            <StatTile label="Dropped" value={String(c.dropped.length)} note={`by ${CHANGE} points or more`} />
            <StatTile label="About the same" value={String(c.same.length)} />
          </TileRow>
          <Text style={[styles.muted, { marginTop: space.sm }]}>
            {`Pass rate: ${c.passedBefore} of ${inClass(data!.before).length} before, ${c.passedAfter} of ${inClass(data!.after).length} now (pass mark ${passMark}%).`}
          </Text>
        </>
      )}

      {c.improved.length > 0 ? (
        <>
          <SectionTitle>Improved</SectionTitle>
          <PairList pairs={c.improved} />
        </>
      ) : null}
      {c.dropped.length > 0 ? (
        <>
          <SectionTitle>Dropped: may need help</SectionTitle>
          <PairList pairs={c.dropped} />
        </>
      ) : null}
      {c.same.length > 0 ? (
        <>
          <SectionTitle
            right={
              <Pressable onPress={() => setShowSame((s) => !s)} accessibilityRole="button">
                <Text style={styles.link}>{showSame ? 'Hide' : 'Show'}</Text>
              </Pressable>
            }
          >
            {`About the same (${c.same.length})`}
          </SectionTitle>
          {showSame ? <PairList pairs={c.same} /> : null}
        </>
      ) : null}

      {c.onlyBefore.length + c.onlyAfter.length > 0 ? (
        <>
          <SectionTitle>In one exam only</SectionTitle>
          <Card style={{ gap: space.sm }}>
            {c.onlyBefore.length > 0 ? (
              <Text style={styles.body}>
                <Text style={styles.strong}>{`Missing from ${afterExam.title}: `}</Text>
                {c.onlyBefore.map((r) => r.name).join(', ')}
              </Text>
            ) : null}
            {c.onlyAfter.length > 0 ? (
              <Text style={styles.body}>
                <Text style={styles.strong}>{`New since ${beforeExam.title}: `}</Text>
                {c.onlyAfter.map((r) => r.name).join(', ')}
              </Text>
            ) : null}
            <Text style={styles.muted}>A name spelt very differently in the two exams also shows here. Fix it on the student&apos;s score.</Text>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

/** The exams to pick from; picking the other side's exam swaps the two. */
function ExamChips({ exams, selected, onPick }: { exams: { examId: number; title: string; when: string }[]; selected: number; onPick: (id: number) => void }) {
  return (
    <View style={styles.chips}>
      {exams.map((e) => (
        <Chip
          key={e.examId}
          label={`${e.title} · ${formatDate(e.when)}`}
          selected={selected === e.examId}
          onPress={() => onPick(e.examId)}
        />
      ))}
    </View>
  );
}

function PairList({ pairs }: { pairs: Pair[] }) {
  return (
    <View style={styles.list}>
      {pairs.map((p, i) => {
        const up = p.change !== null && p.change >= CHANGE;
        const down = p.change !== null && p.change <= -CHANGE;
        return (
          <Pressable
            key={`${p.before.scriptId}:${p.after.scriptId}`}
            onPress={() => router.push({ pathname: '/students/[name]', params: { name: p.name } })}
            accessibilityRole="button"
            accessibilityLabel={`${p.name}, ${formatPercent(p.before.percent)} then ${formatPercent(p.after.percent)}`}
            style={[styles.row, i > 0 && styles.rowLine]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.strong} numberOfLines={1}>
                {p.name}
              </Text>
              <Text style={styles.muted}>{`${p.after.className} · ${formatPercent(p.before.percent)} → ${formatPercent(p.after.percent)}`}</Text>
            </View>
            <View style={[styles.badge, up && { backgroundColor: colors.successSoft }, down && { backgroundColor: colors.warningSoft }]}>
              <Text style={[styles.badgeText, up && { color: colors.success }, down && { color: colors.warning }]}>{formatChange(p.change)}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  body: { fontSize: 15, color: colors.text },
  strong: { fontSize: 15, fontWeight: '700', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  list: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, paddingHorizontal: space.lg },
  rowLine: { borderTopWidth: 1, borderTopColor: '#E6EBF0' },
  badge: { minWidth: 52, paddingVertical: 5, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.border, alignItems: 'center' },
  badgeText: { fontSize: 15, fontWeight: '800', color: colors.text },
});
