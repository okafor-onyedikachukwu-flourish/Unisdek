import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { DateField } from '../../../components/DateField';
import { colors, space } from '../../../components/theme';
import { Banner, Button, Card, Chip, ErrorView, Field, Input, LoadingView, Screen, SectionTitle } from '../../../components/ui';
import { getExam } from '../../../lib/db/exams';
import { createPile, getPile, updatePile } from '../../../lib/db/piles';
import { knownNames, recentSubjects } from '../../../lib/db/scripts';
import { friendlyError } from '../../../lib/errors';
import { today } from '../../../lib/exams';
import { getSaveDefaults, getScanMode, rememberSaveDefaults, setScanMode, type ScanMode } from '../../../lib/scan/pending';
import { useLoad } from '../../../lib/useLoad';

/**
 * Batch scanning, before the camera: the class, subject and date of a pile, set once for all
 * its scripts. With ?pile=ID it changes them for a pile already started (and its saved scripts).
 */
export default function PileSetup() {
  const { id: idParam, pile: pileParam } = useLocalSearchParams<{ id: string; pile?: string }>();
  const db = useSQLiteContext();
  const { data, loading, error, reload } = useLoad(async () => {
    const exam = await getExam(db, Number(idParam));
    if (!exam) throw new Error('This exam was deleted.');
    const pile = pileParam ? await getPile(db, Number(pileParam)) : null;
    if (pileParam && !pile) throw new Error('This pile is finished.');
    const known = await knownNames(db, exam.id);
    return { exam, pile, subjects: await recentSubjects(db), known };
  }, `${idParam}:${pileParam ?? ''}`);

  if (loading) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  return <Form {...data!} />;
}

function Form({
  exam,
  pile,
  subjects,
  known,
}: {
  exam: NonNullable<Awaited<ReturnType<typeof getExam>>>;
  pile: Awaited<ReturnType<typeof getPile>>;
  subjects: string[];
  known: { name: string; classId: number }[];
}) {
  const db = useSQLiteContext();
  const defaults = getSaveDefaults(exam.id);
  const [classId, setClassId] = useState<number | null>(
    pile?.classId ?? (defaults.classId !== null && exam.classes.some((c) => c.id === defaults.classId) ? defaults.classId : (exam.classes[0]?.id ?? null)),
  );
  const [subject, setSubject] = useState(pile?.subject ?? defaults.subject);
  const [writtenOn, setWrittenOn] = useState<string | null>(pile?.writtenOn ?? defaults.writtenOn ?? today());
  const [mode, setMode] = useState<ScanMode>(pile?.sheetType ?? getScanMode(exam.id));
  const [autoSave, setAutoSave] = useState(pile?.autoSave ?? true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const names = classId === null ? 0 : known.filter((k) => k.classId === classId).length;
  const className = exam.classes.find((c) => c.id === classId)?.name ?? 'this class';
  const ready = classId !== null && subject.trim().length > 0 && writtenOn !== null;

  async function start() {
    if (classId === null || writtenOn === null) return;
    setBusy(true);
    setMessage(null);
    try {
      if (pile) {
        await updatePile(db, pile.id, { classId, subject, writtenOn, autoSave });
        router.back();
        return;
      }
      const id = await createPile(db, { examId: exam.id, classId, subject, writtenOn, sheetType: mode, autoSave });
      rememberSaveDefaults(exam.id, { classId, subject: subject.trim(), writtenOn });
      setScanMode(exam.id, mode);
      router.replace({ pathname: '/exams/[id]/scan', params: { id: String(exam.id), pile: String(id) } });
    } catch (e) {
      setMessage(friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: pile ? 'Change the pile' : 'Scan a pile' }} />
      {pile ? (
        <Text style={styles.lead}>
          Change the class, subject or date. Scripts already saved from this pile change with it.
        </Text>
      ) : (
        <Text style={styles.lead}>
          Set these once for the whole pile. Then photograph script after script: Unisdek reads them while you go on, and you check the unsure
          ones at the end. You can change these later.
        </Text>
      )}
      {message ? <Banner tone="danger" icon="alert-circle" title={message} /> : null}

      <Card>
        <Field label="Class">
          <View style={styles.chips}>
            {exam.classes.map((c) => (
              <Chip key={c.id} label={c.name} selected={classId === c.id} onPress={() => setClassId(c.id)} />
            ))}
          </View>
        </Field>
        <Field label="Subject">
          <Input value={subject} onChangeText={setSubject} placeholder="e.g. Mathematics" autoCapitalize="words" maxLength={80} />
        </Field>
        {subjects.length > 0 ? (
          <View style={[styles.chips, { marginTop: -space.sm, marginBottom: space.md }]}>
            {subjects
              .filter((s) => s.toLowerCase() !== subject.trim().toLowerCase())
              .slice(0, 5)
              .map((s) => (
                <Chip key={s} label={s} onPress={() => setSubject(s)} />
              ))}
          </View>
        ) : null}
        <Field label="Date">
          <DateField value={writtenOn} onChange={setWrittenOn} />
        </Field>
        {pile ? null : (
          <Field label="The scripts are on">
            <View style={styles.chips}>
              <Chip label="Unisdek sheets" selected={mode === 'omr'} onPress={() => setMode('omr')} />
              <Chip label="Any paper" selected={mode === 'handwritten'} onPress={() => setMode('handwritten')} />
            </View>
          </Field>
        )}
      </Card>

      <SectionTitle>Saving</SectionTitle>
      <Card>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.strong}>Save clear scripts by themselves</Text>
            <Text style={styles.muted}>
              {autoSave
                ? 'Unisdek saves a script when every answer is clear and the name matches a student it knows. You can still open and change any of them.'
                : 'Every script waits for you to check the name and answers, then Save.'}
            </Text>
          </View>
          <Switch value={autoSave} onValueChange={setAutoSave} accessibilityLabel="Save clear scripts by themselves" />
        </View>
      </Card>
      {Platform.OS === 'web' ? (
        <View style={{ marginTop: space.md }}>
          <Banner
            tone="info"
            icon="information-circle-outline"
            title="In the browser, you type each name"
            text="The web version can't read the names written on scripts (the Android app can). Unisdek still reads and marks every script while you go on; at the end you type each name and save."
          />
        </View>
      ) : autoSave && classId !== null && names === 0 ? (
        <View style={{ marginTop: space.md }}>
          <Banner
            tone="warning"
            icon="people-outline"
            title={`Unisdek doesn't know ${className}'s students yet`}
            text="It can only fill in names it knows, so each script will wait for you to type the name. Add the class list first to save time."
          />
          <Button
            small
            variant="secondary"
            icon="list-outline"
            title={`Add ${className}'s list of names`}
            onPress={() => router.push({ pathname: '/classes/[id]', params: { id: String(classId) } })}
            style={{ marginTop: space.sm, alignSelf: 'flex-start' }}
          />
        </View>
      ) : null}

      <Button
        icon={pile ? 'checkmark' : 'camera'}
        title={pile ? 'Save changes' : 'Start scanning'}
        onPress={start}
        loading={busy}
        disabled={!ready}
        style={{ marginTop: space.xl }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 15, color: colors.muted, marginBottom: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  strong: { fontSize: 15, fontWeight: '700', color: colors.text },
  muted: { fontSize: 13, color: colors.muted, marginTop: 2 },
});
