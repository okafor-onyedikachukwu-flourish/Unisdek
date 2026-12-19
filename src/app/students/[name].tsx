import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressBar, StatTile, TileRow } from '../../components/scores';
import { colors, radius, space } from '../../components/theme';
import { EmptyState, ErrorView, LoadingView, Screen, SectionTitle } from '../../components/ui';
import { allScores } from '../../lib/db/records';
import { formatPercent, formatScore, passes } from '../../lib/db/scores';
import { CHANGE, formatChange, studentRecord } from '../../lib/progress';
import { formatDate } from '../../lib/sheet/render';
import { useSettings } from '../../lib/settings';
import { useLoad } from '../../lib/useLoad';

/** One student's record: every exam they have a score in, oldest first, and how they moved. */
export default function StudentRecord() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const db = useSQLiteContext();
  const { settings } = useSettings();
  const passMark = settings?.passMarkPercent ?? 50;
  const { data, loading, error, reload, refreshing, refresh } = useLoad(async () => studentRecord(name, await allScores(db)), name);

  if (loading) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  const rows = data!;
  if (rows.length === 0) {
    return (
      <Screen>
        <Stack.Screen options={{ title: name }} />
        <EmptyState icon="person-outline" title="No scores yet" text={`${name} has no saved scores.`} />
      </Screen>
    );
  }

  const first = rows[0].percent;
  const last = rows[rows.length - 1].percent;
  const overall = first !== null && last !== null && rows.length > 1 ? last - first : null;
  const known = rows.filter((r) => r.percent !== null).map((r) => r.percent!);
  const best = known.length ? Math.max(...known) : null;
  const classes = [...new Set(rows.map((r) => r.className))].join(', ');

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Stack.Screen options={{ title: name }} />
      <Text style={styles.muted}>{`${classes} · ${rows.length} ${rows.length === 1 ? 'exam' : 'exams'}`}</Text>
      <View style={{ height: space.md }} />
      <TileRow>
        <StatTile label="Latest" value={formatPercent(last)} />
        <StatTile tone={overall !== null && overall >= 0 ? 'success' : 'plain'} label="Since the first" value={overall === null ? '–' : `${formatChange(overall)}`} note={overall === null ? undefined : 'points'} />
        <StatTile label="Best" value={formatPercent(best)} />
      </TileRow>

      <SectionTitle>Every exam, oldest first</SectionTitle>
      <View style={styles.list}>
        {rows.map((r, i) => {
          const up = r.change !== null && r.change >= CHANGE;
          const down = r.change !== null && r.change <= -CHANGE;
          const pass = passes(r.percent, passMark);
          return (
            <Pressable
              key={r.scriptId}
              onPress={() => router.push({ pathname: '/scripts/[id]', params: { id: String(r.scriptId) } })}
              accessibilityRole="button"
              style={[styles.row, i > 0 && styles.rowLine]}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.strong} numberOfLines={1}>
                  {r.examTitle}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>{`${r.subject} · ${r.className} · ${formatDate(r.writtenOn)}`}</Text>
                <ProgressBar value={(r.percent ?? 0) / 100} color={pass ? colors.success : colors.warning} />
                <Text style={styles.muted}>{`${formatScore(r.score)} of ${formatScore(r.maxScore)} · ${formatPercent(r.percent)}`}</Text>
              </View>
              {r.change !== null ? (
                <View style={[styles.badge, up && { backgroundColor: colors.successSoft }, down && { backgroundColor: colors.warningSoft }]}>
                  <Text style={[styles.badgeText, up && { color: colors.success }, down && { color: colors.warning }]}>{formatChange(r.change)}</Text>
                </View>
              ) : null}
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.muted, { marginTop: space.sm }]}>
        The numbers on the right are the change in percentage points from the exam before. Scores are matched by name, so keep each student&apos;s name the same.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: 15, fontWeight: '700', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  list: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, paddingHorizontal: space.lg },
  rowLine: { borderTopWidth: 1, borderTopColor: '#EEF0F5' },
  badge: { minWidth: 48, paddingVertical: 5, paddingHorizontal: 8, borderRadius: radius.pill, backgroundColor: colors.border, alignItems: 'center' },
  badgeText: { fontSize: 14, fontWeight: '800', color: colors.text },
});
