import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatTile, TileRow } from '../../components/scores';
import { colors, radius, space } from '../../components/theme';
import { Banner, Button, Card, confirm, ErrorView, LoadingView, Screen, SectionTitle } from '../../components/ui';
import { pendingFromPile, watchPiles } from '../../lib/batch/reader';
import { finishPile, getPile, listPileScripts, nextToCheck, pagesOf, removePileScript, type Pile, type PileScript } from '../../lib/db/piles';
import { formatScore } from '../../lib/db/scores';
import { friendlyError } from '../../lib/errors';
import { setPending } from '../../lib/scan/pending';
import { formatDate } from '../../lib/sheet/render';
import { useLoad } from '../../lib/useLoad';

/** A pile of scripts (batch scanning): what Unidesc has read, saved, and left for the teacher to check. */
export default function PileScreen() {
  const { id: idParam } = useLocalSearchParams<{ id: string }>();
  const id = Number(idParam);
  const db = useSQLiteContext();
  const [message, setMessage] = useState<string | null>(null);
  const { data, loading, error, reload, refreshing, refresh } = useLoad(async () => {
    const pile = await getPile(db, id);
    if (!pile) return null;
    return { pile, scripts: await listPileScripts(db, id) };
  }, idParam);

  // Unidesc goes on reading while this page is open: show each script as it is done.
  useEffect(() => watchPiles(reload), [reload]);

  if (loading) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  if (!data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Pile' }} />
        <Banner tone="success" icon="checkmark-circle" title="This pile is finished" text="Its saved scores are in the exam's Scores." />
      </Screen>
    );
  }
  const { pile, scripts } = data;
  const reading = scripts.filter((s) => ['open', 'new', 'reading', 'gemini', 'asking'].includes(s.status));
  const toCheck = scripts.filter((s) => s.status === 'check');
  const saved = scripts.filter((s) => s.status === 'saved');
  const canOpen = toCheck.filter((s) => s.answers !== null);

  async function open(item: PileScript) {
    setMessage(null);
    try {
      const fresh = await getPile(db, pile.id);
      if (!fresh) return;
      setPending(pendingFromPile(item, fresh));
      router.push({ pathname: '/exams/[id]/result', params: { id: String(pile.examId), item: String(item.id) } });
    } catch (e) {
      setMessage(friendlyError(e));
    }
  }

  async function checkAll() {
    const first = await nextToCheck(db, pile.id);
    if (first) await open(first);
  }

  async function remove(item: PileScript) {
    const ok = await confirm(`Remove script ${item.number}?`, 'Its photo is deleted. Photograph it again with Scan more scripts.', 'Remove');
    if (!ok) return;
    await removePileScript(db, item.id).catch((e) => setMessage(friendlyError(e)));
    reload();
  }

  async function finish() {
    const left = toCheck.length + reading.length;
    const ok = await confirm(
      'Finish this pile?',
      left > 0
        ? `${left} ${left === 1 ? 'script is' : 'scripts are'} not saved yet and will be deleted. The ${saved.length} saved ${saved.length === 1 ? 'score stays' : 'scores stay'} in Scores.`
        : `The ${saved.length} saved ${saved.length === 1 ? 'score stays' : 'scores stay'} in Scores. Only this pile's page goes away.`,
      'Finish',
    );
    if (!ok) return;
    try {
      await finishPile(db, pile.id);
      router.back();
    } catch (e) {
      setMessage(friendlyError(e));
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Stack.Screen options={{ title: `Pile: ${pile.className}` }} />
      {message ? <Banner tone="danger" icon="alert-circle" title={message} /> : null}

      <Card>
        <Text style={styles.title}>{pile.examTitle}</Text>
        <Text style={styles.muted}>{details(pile)}</Text>
        <Button
          small
          variant="secondary"
          icon="create-outline"
          title="Change class, subject or date"
          onPress={() => router.push({ pathname: '/exams/[id]/pile', params: { id: String(pile.examId), pile: String(pile.id) } })}
          style={{ marginTop: space.md, alignSelf: 'flex-start' }}
        />
      </Card>

      <View style={{ marginTop: space.md }}>
        <TileRow>
          <StatTile label="Photographed" value={String(scripts.length)} />
          <StatTile tone="success" label="Saved" value={String(saved.length)} />
          <StatTile label="To check" value={String(toCheck.length)} />
        </TileRow>
      </View>

      {reading.length > 0 ? (
        <Card style={{ marginTop: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.body, { flex: 1 }]}>
            {`Reading ${reading.length} ${reading.length === 1 ? 'script' : 'scripts'}… Unidesc keeps going while the app is open.`}
          </Text>
        </Card>
      ) : null}

      <View style={{ gap: space.sm, marginTop: space.lg }}>
        {canOpen.length > 0 ? (
          <Button icon="checkmark-done" title={`Check the ${canOpen.length} unsure ${canOpen.length === 1 ? 'script' : 'scripts'}`} onPress={checkAll} />
        ) : null}
        <Button
          variant={canOpen.length > 0 ? 'secondary' : 'primary'}
          icon="camera"
          title="Scan more scripts"
          onPress={() => router.push({ pathname: '/exams/[id]/scan', params: { id: String(pile.examId), pile: String(pile.id), from: 'pile' } })}
        />
      </View>

      {toCheck.length > 0 ? (
        <>
          <SectionTitle>{`To check (${toCheck.length})`}</SectionTitle>
          <View style={styles.list}>
            {toCheck.map((s, i) => (
              <CheckRow key={s.id} item={s} first={i === 0} onOpen={() => open(s)} onRemove={() => remove(s)} />
            ))}
          </View>
        </>
      ) : scripts.length > 0 && reading.length === 0 ? (
        <Card style={{ marginTop: space.lg }}>
          <Text style={styles.body}>Nothing to check. Every script of this pile is saved.</Text>
        </Card>
      ) : null}

      {saved.length > 0 ? (
        <>
          <SectionTitle>{`Saved (${saved.length})`}</SectionTitle>
          <Text style={[styles.muted, { marginBottom: space.sm }]}>
            {pile.autoSave ? 'Unidesc saved the clear ones by itself. Tap one to look at it or change an answer.' : 'Tap one to look at it or change an answer.'}
          </Text>
          <View style={styles.list}>
            {saved.map((s, i) => (
              <SavedRow key={s.id} item={s} first={i === 0} />
            ))}
          </View>
        </>
      ) : null}

      <Button variant="ghost" icon="flag-outline" title="Finish this pile" onPress={finish} style={{ marginTop: space.xl }} />
    </Screen>
  );
}

function details(p: Pile): string {
  return [p.className, p.subject, formatDate(p.writtenOn), p.sheetType === 'omr' ? 'Unidesc sheets' : 'Any paper'].join(' · ');
}

function why(item: PileScript): string {
  const unsure = (item.answers ?? []).filter((a) => a.unsure || a.chosen === null).length;
  const parts: string[] = [];
  if (item.note) parts.push(item.note);
  else if (unsure > 0) parts.push(`${unsure} ${unsure === 1 ? 'answer' : 'answers'} to check.`);
  if (parts.length === 0) parts.push('Ready: check the name and Save.');
  return parts.join(' ');
}

function CheckRow({ item, first, onOpen, onRemove }: { item: PileScript; first: boolean; onOpen: () => void; onRemove: () => void }) {
  const photo = pagesOf(item.photos)[0];
  const title = item.studentName ?? (item.nameRead ? `"${item.nameRead}"` : 'Name not read');
  const content = (
    <View style={[styles.row, !first && styles.rowLine]}>
      {photo ? <Image source={{ uri: photo.uri }} style={styles.thumb} resizeMode="cover" /> : <View style={styles.thumb} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>{`Script ${item.number} · ${title}`}</Text>
        <Text style={[styles.muted, item.answers === null && { color: colors.warning }]} numberOfLines={3}>
          {why(item)}
        </Text>
      </View>
      {item.answers !== null ? (
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      ) : (
        <Button small variant="secondary" title="Remove" onPress={onRemove} />
      )}
    </View>
  );
  return item.answers !== null ? (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Check script ${item.number}`}>
      {content}
    </Pressable>
  ) : (
    content
  );
}

function SavedRow({ item, first }: { item: PileScript; first: boolean }) {
  const pct = item.maxScore ? Math.round((100 * (item.score ?? 0)) / item.maxScore) : null;
  const score = item.maxScore ? `${formatScore(item.score ?? 0)}/${formatScore(item.maxScore)}${pct === null ? '' : ` (${pct}%)`}` : '';
  return (
    <Pressable
      disabled={item.scriptId === null}
      onPress={() => router.push({ pathname: '/scripts/[id]', params: { id: String(item.scriptId) } })}
      accessibilityRole="button"
      style={[styles.row, !first && styles.rowLine]}
    >
      <Ionicons name="checkmark-circle" size={22} color={colors.success} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {item.studentName ?? 'Saved'}
        </Text>
        <Text style={styles.muted}>{item.scriptId === null ? `Script ${item.number} · deleted since` : `Script ${item.number} · ${score}`}</Text>
      </View>
      {item.scriptId !== null ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '800', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  list: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, paddingHorizontal: space.lg },
  rowLine: { borderTopWidth: 1, borderTopColor: '#E6EBF0' },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  thumb: { width: 44, height: 58, borderRadius: 6, backgroundColor: colors.border },
});
