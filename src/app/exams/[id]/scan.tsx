import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Paths } from 'expo-file-system';
import { colors, radius, space } from '../../../components/theme';
import { Button, EmptyState, ErrorView, LoadingView } from '../../../components/ui';
import { kickPiles, watchPiles } from '../../../lib/batch/reader';
import { getExam, type Exam } from '../../../lib/db/exams';
import {
  addPilePage,
  addPileScript,
  closeOpen,
  getPile,
  keepPilePhoto,
  lastPileScriptId,
  pileCounts,
  removePileScript,
  unreadable,
  type Pile,
  type PileCounts,
} from '../../../lib/db/piles';
import { queuedPhotoNames } from '../../../lib/db/queue';
import { friendlyError } from '../../../lib/errors';
import { formatMarks } from '../../../lib/exams';
import { MAX_PAGES, preparePage, readHandwrittenScript, type PreparedPage } from '../../../lib/handwriting/script';
import { omrAnswers } from '../../../lib/scan/answers';
import { deletePhoto, getScanMode, setPending, setScanMode, takeLastSaved, tidyScanPhotos, type ScanMode } from '../../../lib/scan/pending';
import { loadPhoto, saveGrayJpeg } from '../../../lib/scan/photo';
import { READ_HINTS, fieldsImage, readSheet, straighten } from '../../../lib/scan/read';
import { useSettings } from '../../../lib/settings';
import { useLoad } from '../../../lib/useLoad';
import { sharpenCamera, takeSharpPhoto } from '../../../lib/platform/camera';

export default function ScanScreen() {
  // pile: photograph a pile of scripts (batch scanning); from=pile: opened from the pile's page.
  const { id: idParam, pile: pileParam, from } = useLocalSearchParams<{ id: string; pile?: string; from?: string }>();
  const db = useSQLiteContext();
  const [permission, requestPermission] = useCameraPermissions();
  const { data, loading, error, reload } = useLoad(async () => {
    const e = await getExam(db, Number(idParam));
    if (!e) throw new Error('This exam was deleted.');
    const pile = pileParam ? await getPile(db, Number(pileParam)) : null;
    if (pileParam && !pile) throw new Error('This pile is finished.');
    return { exam: e, pile };
  }, `${idParam}:${pileParam ?? ''}`);

  if (loading || !permission) return <LoadingView />;
  if (error && !data) return <ErrorView message={error} onRetry={reload} />;
  if (!permission.granted) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <EmptyState
          icon="camera-outline"
          title="Allow the camera"
          text="Unisdek needs the camera to photograph answer scripts. Photos stay on this phone and are deleted after you save or discard."
          action={
            <Button
              title={permission.canAskAgain ? 'Allow camera' : 'Open settings'}
              onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())}
            />
          }
        />
      </View>
    );
  }
  return <Scanner exam={data!.exam} pile={data!.pile} backToPile={from === 'pile'} />;
}

type Notice = { tone: 'warning' | 'success'; title: string; text: string };

function Scanner({ exam, pile, backToPile }: { exam: Exam; pile: Pile | null; backToPile: boolean }) {
  const insets = useSafeAreaInsets();
  const db = useSQLiteContext();
  const { settings } = useSettings();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saved, setSaved] = useState(exam.saved);
  const [mode, setMode] = useState<ScanMode>(() => pile?.sheetType ?? getScanMode(exam.id));
  const [pages, setPages] = useState<PreparedPage[]>([]);
  const pagesRef = useRef(pages);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  useEffect(() => {
    queuedPhotoNames(db)
      .then((names) => tidyScanPhotos(names))
      .catch(() => undefined);
    // Pages photographed but never read are deleted when the camera closes.
    return () => {
      for (const p of pagesRef.current) deletePhoto(p.uri);
    };
  }, [db]);

  // ---- Pile (batch scanning): photograph script after script; Unisdek reads them meanwhile. ----
  const [counts, setCounts] = useState<PileCounts | null>(null);
  /** Handwritten piles: the script being photographed, which may get more pages. */
  const [openItem, setOpenItem] = useState<{ id: number; pages: number } | null>(null);
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState<number | null>(null);
  /** A script of this pile Unisdek could not read at all: the teacher can photograph it again now. */
  const [unread, setUnread] = useState<{ itemId: number; number: number; text: string } | null>(null);
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const kick = useCallback(() => {
    if (settingsRef.current) kickPiles(db, settingsRef.current);
  }, [db]);

  useEffect(() => {
    if (!pile) return;
    let active = true;
    let since = Infinity;
    const shown = new Set<number>();
    const refresh = async () => {
      const c = await pileCounts(db, pile.id);
      if (!active) return;
      setCounts(c);
      const fresh = (await unreadable(db, pile.id, since)).filter((b) => !shown.has(b.id));
      if (!active || fresh.length === 0) return;
      for (const b of fresh) shown.add(b.id);
      const b = fresh[fresh.length - 1];
      setUnread({ itemId: b.id, number: b.number, text: b.note ?? '' });
    };
    lastPileScriptId(db)
      .then((id) => {
        since = id;
        return refresh();
      })
      .catch(() => undefined);
    const stop = watchPiles(() => {
      refresh().catch(() => undefined);
    });
    return () => {
      active = false;
      stop();
      // Leaving the camera: the script being photographed is complete.
      closeOpen(db, pile.id)
        .then(kick)
        .catch(() => undefined);
    };
  }, [db, pile, kick]);

  useEffect(() => {
    if (taken === null) return;
    const t = setTimeout(() => setTaken(null), 1200);
    return () => clearTimeout(t);
  }, [taken]);

  /** Photographs one script of the pile; `addPage` adds the photo to the open handwritten script. */
  async function snapPile(addPage: boolean) {
    if (!pile || taking || !ready || !camera.current) return;
    setTaking(true);
    try {
      const photo = await takeSharpPhoto(camera.current, 0.85);
      if (!photo) return;
      const stored = keepPilePhoto(photo.uri, photo.width, photo.height);
      if (pile.sheetType === 'omr') {
        await addPileScript(db, pile.id, [stored], 'new');
      } else if (addPage && openItem && openItem.pages < MAX_PAGES && (await addPilePage(db, openItem.id, stored))) {
        setOpenItem({ id: openItem.id, pages: openItem.pages + 1 });
      } else {
        await closeOpen(db, pile.id);
        const id = await addPileScript(db, pile.id, [stored], 'open');
        setOpenItem({ id, pages: 1 });
      }
      setTaken((counts?.total ?? 0) + (addPage ? 0 : 1));
      kick();
    } catch (e) {
      setNotice({ tone: 'warning', title: 'Something went wrong', text: friendlyError(e) });
    } finally {
      setTaking(false);
    }
  }

  /** Several photos from the gallery, or the page scanner's pages: each photo is one script (the scanner's pages are one script). */
  async function addToPile(photos: { uri: string; width?: number; height?: number }[], oneScript: boolean) {
    if (!pile || photos.length === 0) return;
    await closeOpen(db, pile.id);
    setOpenItem(null);
    if (oneScript) {
      await addPileScript(db, pile.id, photos.slice(0, MAX_PAGES).map((p) => keepPilePhoto(p.uri, p.width, p.height)), 'new');
    } else {
      for (const p of photos) await addPileScript(db, pile.id, [keepPilePhoto(p.uri, p.width, p.height)], 'new');
    }
    kick();
    const n = oneScript ? 1 : photos.length;
    setNotice({ tone: 'success', title: `${n} ${n === 1 ? 'script' : 'scripts'} added`, text: 'Unisdek is reading them. Go on with the next one.' });
  }

  async function leavePile() {
    if (!pile) return;
    try {
      await closeOpen(db, pile.id);
    } catch {
      // Read when the app opens next.
    }
    setOpenItem(null);
    kick();
    if (backToPile) router.back();
    else router.replace({ pathname: '/piles/[id]', params: { id: String(pile.id) } });
  }

  async function removeUnread() {
    if (!unread) return;
    await removePileScript(db, unread.itemId).catch(() => undefined);
    setUnread(null);
  }

  // Coming back from the result screen: show what was just saved or kept.
  useFocusEffect(
    useCallback(() => {
      const last = takeLastSaved(exam.id);
      if (!last) return;
      if (last.kept) {
        setNotice({ tone: 'success', title: 'Kept for later', text: 'Find it on the Scan tab. Unisdek asks Gemini about it when you are online.' });
        return;
      }
      setSaved((n) => n + 1);
      setNotice({ tone: 'success', title: `Saved: ${last.name}`, text: `${formatMarks(last.score)} of ${last.maxScore}. Scan the next script.` });
    }, [exam.id]),
  );

  // Full-size photos (12 MP and more) are slow to take and to shrink, and Unisdek only needs about
  // 2000 pixels. Use the smallest picture size the camera offers that is still big enough.
  async function onCameraReady() {
    setReady(true);
    // The web version: ask the browser's camera for its sharpest picture (it starts at 640 × 480).
    if (Platform.OS === 'web') void sharpenCamera();
    if (pictureSize !== undefined || Platform.OS === 'web') return;
    try {
      const sizes = (await camera.current?.getAvailablePictureSizesAsync()) ?? [];
      setPictureSize(smallestEnough(sizes, 2000));
    } catch {
      setPictureSize('');
    }
  }

  function switchMode(next: ScanMode) {
    if (next === mode) return;
    for (const p of pages) deletePhoto(p.uri);
    setPages([]);
    setNotice(null);
    setMode(next);
    setScanMode(exam.id, next);
  }

  async function readUnisdekSheet(uri: string) {
    const g = await loadPhoto(uri);
    dropCacheCopy(uri);
    const read = readSheet(g, { questionCount: exam.questionCount, optionCount: exam.optionCount });
    if (!read.ok) {
      setNotice({
        tone: 'warning',
        title: 'Try again',
        text:
          read.reason === 'no-markers'
            ? `${READ_HINTS['no-markers']} For answers written on plain paper, switch to Any paper above.`
            : READ_HINTS[read.reason],
      });
      return;
    }
    // A straightened copy of the page lets the teacher check unclear answers on the result screen.
    const page = straighten(g, read.toImage, 3);
    const imageUri = await saveGrayJpeg(page, `${randomUUID()}.jpg`, 70);
    // The name, class and subject boxes, sharp, for the result screen to read and fill in the form.
    const fields = fieldsImage(g, read.toImage);
    const fieldsUri = await saveGrayJpeg(fields.gray, `fields-${randomUUID()}.jpg`, 85).catch(() => null);
    setPending({
      examId: exam.id,
      sheetType: 'omr',
      pages: [{ uri: imageUri, width: page.width, height: page.height }],
      answers: omrAnswers(read.answers, exam.questionCount),
      readBy: 'phone',
      fieldsImage: fieldsUri ? { uri: fieldsUri, rows: fields.rows } : undefined,
    });
    router.push({ pathname: '/exams/[id]/result', params: { id: String(exam.id) } });
  }

  /** Adds page photos to the handwritten script being photographed; returns all its pages. */
  async function addPages(uris: string[]): Promise<PreparedPage[]> {
    const room = MAX_PAGES - pages.length;
    const added: PreparedPage[] = [];
    for (const uri of uris.slice(0, room)) {
      added.push(await preparePage(uri));
      dropCacheCopy(uri);
    }
    const all = [...pages, ...added];
    setPages(all);
    if (uris.length > room) {
      setNotice({ tone: 'warning', title: `${MAX_PAGES} pages at most`, text: `Unisdek reads up to ${MAX_PAGES} pages of one script. The rest were left out.` });
    }
    return all;
  }

  async function readScript(list: PreparedPage[]) {
    if (list.length === 0) return;
    if (!settings) throw new Error('Unisdek is still starting. Try again in a moment.');
    const r = await readHandwrittenScript({
      examId: exam.id,
      questionCount: exam.questionCount,
      optionCount: exam.optionCount,
      pages: list,
      settings,
    });
    pagesRef.current = []; // the result screen (or nobody, if none were found) owns them now
    setPages([]);
    if (!r.ok) {
      setNotice({ tone: 'warning', title: 'No answers found', text: r.message });
      return;
    }
    setPending(r.pending);
    router.push({ pathname: '/exams/[id]/result', params: { id: String(exam.id) } });
  }

  async function run(text: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(text);
    setNotice(null);
    await new Promise((r) => setTimeout(r, 30)); // let the busy screen appear before the heavy work
    try {
      await work();
    } catch (e) {
      setNotice({ tone: 'warning', title: 'Something went wrong', text: friendlyError(e) });
    } finally {
      setBusy(null);
    }
  }

  const capture = () =>
    pile
      ? snapPile(false)
      : run(mode === 'omr' ? 'Reading the sheet…' : 'Saving the page…', async () => {
      if (!ready || !camera.current) return;
      if (mode === 'handwritten' && pages.length >= MAX_PAGES) {
        setNotice({ tone: 'warning', title: `${MAX_PAGES} pages at most`, text: 'Tap Read script, or remove a page first.' });
        return;
      }
      const photo = await takeSharpPhoto(camera.current, 0.9);
      if (!photo) return;
      if (mode === 'omr') await readUnisdekSheet(photo.uri);
      else await addPages([photo.uri]);
    });

  const fromGallery = () =>
    run(mode === 'omr' ? 'Reading the sheet…' : 'Adding the pages…', async () => {
      if (pile) {
        const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: 60, orderedSelection: true });
        if (res.canceled) return;
        setBusy('Adding the scripts…');
        await addToPile(res.assets, false);
        return;
      }
      if (mode === 'omr') {
        const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
        if (res.canceled) return;
        const a = res.assets[0];
        await readUnisdekSheet(a.uri);
        return;
      }
      const room = MAX_PAGES - pages.length;
      if (room <= 0) return;
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        allowsMultipleSelection: room > 1,
        selectionLimit: room,
        orderedSelection: true,
      });
      if (res.canceled) return;
      await addPages(res.assets.map((a) => a.uri));
    });

  // Google's page scanner finds the page edges, flattens the page and cleans it up.
  const pageScanner = () =>
    run('Opening the page scanner…', async () => {
      const result = await CameraView.scanDocumentAsync();
      if (!result || result.pages.length === 0) return;
      if (pile) {
        await addToPile(result.pages.map((uri) => ({ uri })), true);
        return;
      }
      setBusy('Saving the pages…');
      const all = await addPages(result.pages);
      await readScript(all);
    });

  const readNow = () => run('Reading the writing…', () => readScript(pages));

  function removePage(i: number) {
    deletePhoto(pages[i].uri);
    setPages((list) => list.filter((_, j) => j !== i));
  }

  const keyMissing = exam.questionCount - exam.keySet;
  const canUseScanner = mode === 'handwritten' && CameraView.isDocumentScannerAvailable;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        ref={camera}
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        pictureSize={pictureSize || undefined}
        onCameraReady={onCameraReady}
      />

      {mode === 'omr' ? (
        <View pointerEvents="none" style={styles.guides}>
          {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
            <View key={c} style={[styles.corner, styles[c]]} />
          ))}
        </View>
      ) : null}

      <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]}>
        <View style={styles.topRow}>
          <RoundButton icon="close" label="Close" onPress={() => (pile ? leavePile() : router.back())} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={styles.title} numberOfLines={1}>
              {exam.title}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {pile
                ? `Pile · ${pile.className} · ${pile.subject}`
                : saved === 0
                  ? 'No scripts saved yet'
                  : `${saved} ${saved === 1 ? 'script' : 'scripts'} saved`}
            </Text>
          </View>
          {Platform.OS === 'web' ? (
            <View style={{ width: 52 }} /> // browsers can't switch the phone's light on
          ) : (
            <RoundButton icon={torch ? 'flash' : 'flash-off'} label="Light" onPress={() => setTorch((t) => !t)} />
          )}
        </View>
        {pile ? (
          <View style={styles.counts} accessibilityLiveRegion="polite">
            <Count label="taken" value={counts?.total ?? 0} />
            <Count label="saved" value={counts?.saved ?? 0} />
            <Count label="to check" value={counts?.check ?? 0} tone={counts?.check ? 'warning' : undefined} />
            {counts && counts.reading + counts.gemini > 0 ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <ActivityIndicator size="small" color="#fff" />
                <Text style={styles.countLabel}>{`reading ${counts.reading + counts.gemini}`}</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.modes} accessibilityRole="tablist">
            <ModeButton label="Unisdek sheet" selected={mode === 'omr'} onPress={() => switchMode('omr')} />
            <ModeButton label="Any paper" selected={mode === 'handwritten'} onPress={() => switchMode('handwritten')} />
          </View>
        )}
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
        {notice ? (
          <View style={[styles.card, { backgroundColor: notice.tone === 'success' ? colors.successSoft : colors.warningSoft }]}>
            <Text style={{ color: notice.tone === 'success' ? colors.success : colors.warning, fontWeight: '700' }}>{notice.title}</Text>
            <Text style={{ color: colors.text, marginTop: 2 }}>{notice.text}</Text>
          </View>
        ) : null}

        {pile && unread ? (
          <View style={[styles.card, { backgroundColor: colors.warningSoft }]}>
            <Text style={{ color: colors.warning, fontWeight: '700' }}>{`Script ${unread.number} could not be read`}</Text>
            <Text style={{ color: colors.text, marginTop: 2 }}>{unread.text}</Text>
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
              <Button small icon="refresh" title="Remove it, I'll photograph it again" onPress={removeUnread} />
              <Button small variant="ghost" title="Later" onPress={() => setUnread(null)} />
            </View>
          </View>
        ) : null}

        {pile && !notice && !unread ? (
          <View style={[styles.card, { backgroundColor: 'rgba(255,255,255,0.92)' }]}>
            {pile.sheetType === 'omr' ? (
              <Text style={{ color: colors.text }}>
                Photograph one sheet after another, with all four black squares showing. Unisdek reads and saves them while you go on: no need to wait.
              </Text>
            ) : openItem ? (
              <>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{`This script: ${openItem.pages} ${openItem.pages === 1 ? 'page' : 'pages'}`}</Text>
                <Text style={{ color: colors.text, marginTop: 2 }}>
                  {openItem.pages < MAX_PAGES
                    ? 'Answers on another page too? Tap Next page. Otherwise photograph the next script with the big button.'
                    : 'That is the most pages for one script. Photograph the next script.'}
                </Text>
                {openItem.pages < MAX_PAGES ? (
                  <Button small icon="add" title="Next page of this script" onPress={() => snapPile(true)} disabled={taking} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
                ) : null}
              </>
            ) : (
              <Text style={{ color: colors.text }}>
                Photograph each student&apos;s answers flat and close. Unisdek reads them while you go on. If a script runs onto more pages, tap Next page after its first page (up to {MAX_PAGES} pages).
              </Text>
            )}
          </View>
        ) : null}

        {pile ? null : mode === 'handwritten' && pages.length > 0 ? (
          <View style={[styles.card, { backgroundColor: 'rgba(255,255,255,0.95)' }]}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>
              {pages.length} {pages.length === 1 ? 'page' : 'pages'} of this script
            </Text>
            <ScrollView horizontal style={{ marginVertical: space.sm }} contentContainerStyle={{ gap: space.sm }}>
              {pages.map((p, i) => (
                <View key={p.uri}>
                  <Image source={{ uri: p.uri }} style={styles.thumb} />
                  <Pressable onPress={() => removePage(i)} accessibilityLabel={`Remove page ${i + 1}`} hitSlop={8} style={styles.thumbRemove}>
                    <Ionicons name="close" size={14} color="#fff" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
            <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space.sm }}>
              {pages.length < MAX_PAGES
                ? `Answers on another page too? Tap Next page (up to ${MAX_PAGES} pages). Otherwise read the script now.`
                : 'That is the most pages for one script.'}
            </Text>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              {pages.length < MAX_PAGES ? (
                <Button variant="secondary" icon="add" title="Next page" onPress={capture} disabled={busy !== null || !ready} style={{ flex: 1 }} />
              ) : null}
              <Button title="Read script" icon="checkmark" onPress={readNow} style={{ flex: 1 }} />
            </View>
          </View>
        ) : !notice ? (
          <View style={[styles.card, { backgroundColor: 'rgba(255,255,255,0.92)' }]}>
            {mode === 'omr' ? (
              <Text style={{ color: colors.text }}>
                Lay the Unisdek sheet flat in good light and fit the whole page in the frame, so all four black squares show.
              </Text>
            ) : (
              <>
                <Text style={{ color: colors.text }}>
                  Photograph the student&apos;s answers flat, in good light, close enough to read. Answers should be written as a number and a
                  letter, like 1. B. If the answers run onto more pages, tap Next page after the first one (up to {MAX_PAGES} pages).
                </Text>
                {canUseScanner ? (
                  <Button small variant="secondary" icon="document-outline" title="Use the page scanner" onPress={pageScanner} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
                ) : null}
              </>
            )}
            {keyMissing > 0 ? (
              <Text style={{ color: colors.warning, marginTop: 4 }}>
                {`${keyMissing} ${keyMissing === 1 ? 'question has' : 'questions have'} no answer in the key yet, so ${keyMissing === 1 ? 'it gives' : 'they give'} no marks until you set ${keyMissing === 1 ? 'it' : 'them'}.`}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.controls}>
          <RoundButton icon="images-outline" label="Choose a photo" onPress={fromGallery} />
          <Pressable
            onPress={capture}
            disabled={busy !== null || !ready || taking}
            accessibilityLabel={pile ? (mode === 'omr' ? 'Photograph the next sheet' : 'Photograph the next script') : mode === 'omr' ? 'Take photo' : `Photograph page ${pages.length + 1}`}
            style={({ pressed }) => [styles.shutter, (pressed || busy !== null || taking) && { opacity: 0.6 }]}
          >
            <View style={styles.shutterInner} />
            {taken !== null ? (
              <View style={styles.taken} pointerEvents="none">
                <Ionicons name="checkmark" size={16} color="#fff" />
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{taken}</Text>
              </View>
            ) : null}
          </Pressable>
          {pile ? (
            <RoundButton icon="checkmark-done" label="Done" onPress={leavePile} />
          ) : canUseScanner && pages.length === 0 ? (
            <RoundButton icon="document-outline" label="Use the page scanner" onPress={pageScanner} />
          ) : (
            <RoundButton icon="checkmark-done" label="Done" onPress={() => router.back()} />
          )}
        </View>
      </View>

      {busy ? (
        <View style={styles.busy}>
          <ActivityIndicator size="large" color="#fff" />
          <Text style={{ color: '#fff', marginTop: space.sm, fontWeight: '600', textAlign: 'center', paddingHorizontal: space.xl }}>{busy}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The smallest "WxH" size whose longest side is at least `min` pixels; '' (the camera's own choice) when none is. */
function smallestEnough(sizes: string[], min: number): string {
  let best = '';
  let bestArea = Infinity;
  for (const s of sizes) {
    const m = /^(\d+)x(\d+)$/.exec(s);
    if (!m) continue;
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (Math.max(w, h) < min || Math.min(w, h) < min * 0.7) continue;
    if (w * h < bestArea) {
      best = s;
      bestArea = w * h;
    }
  }
  return best;
}

/** Camera, picker and page-scanner photos are copies in the app's cache: delete them once Unisdek has its own copy. */
function dropCacheCopy(uri: string) {
  try {
    if (uri.startsWith(Paths.cache.uri)) deletePhoto(uri);
  } catch {
    // Not important.
  }
}

function ModeButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      style={[styles.mode, selected && { backgroundColor: '#fff' }]}
    >
      <Text style={{ color: selected ? colors.primary : '#fff', fontWeight: '700', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: 'warning' }) {
  return (
    <Text style={styles.countLabel}>
      <Text style={[styles.countValue, tone === 'warning' && { color: '#F2D98A' }]}>{value}</Text>
      {` ${label}`}
    </Text>
  );
}

function RoundButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [styles.round, pressed && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={24} color="#fff" />
    </Pressable>
  );
}

const GUIDE = 34;
const styles = StyleSheet.create({
  guides: { position: 'absolute', top: '18%', bottom: '24%', left: '8%', right: '8%' },
  corner: { position: 'absolute', width: GUIDE, height: GUIDE, borderColor: 'rgba(255,255,255,0.9)' },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 6 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 6 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 6 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 6 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  modes: { flexDirection: 'row', alignSelf: 'center', backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: radius.pill, padding: 3 },
  mode: { paddingVertical: 6, paddingHorizontal: space.lg, borderRadius: radius.pill },
  title: { color: '#fff', fontSize: 16, fontWeight: '700' },
  subtitle: { color: 'rgba(255,255,255,0.8)', fontSize: 13 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, gap: space.md },
  card: { backgroundColor: '#fff', borderRadius: radius.md, padding: space.md },
  thumb: { width: 54, height: 72, borderRadius: 6, backgroundColor: colors.border },
  thumbRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md },
  round: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 78, height: 78, borderRadius: 39, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff' },
  counts: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: space.lg, paddingVertical: 4 },
  countLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 14 },
  countValue: { color: '#fff', fontSize: 17, fontWeight: '800' },
  taken: {
    position: 'absolute',
    top: -10,
    right: -14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.success,
  },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
});
