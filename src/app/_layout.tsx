import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { Suspense, useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../components/theme';
import { ErrorView, LoadingView } from '../components/ui';
import { kickPiles } from '../lib/batch/reader';
import { DB_NAME, prepareDatabase } from '../lib/db';
import { initPlatform } from '../lib/platform/init';
import { isFromOlderVersion, openNewestVersion } from '../lib/platform/newVersion';
import { friendlyError } from '../lib/errors';
import { SettingsProvider, useSettings } from '../lib/settings';

export default function RootLayout() {
  // The web version first loads the photos it keeps in the browser.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    initPlatform()
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);
  if (!ready) return <LoadingView />;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Suspense fallback={<LoadingView />}>
        <SQLiteProvider databaseName={DB_NAME} onInit={prepareDatabase} useSuspense>
          <SettingsProvider>
            <RootNavigator />
          </SettingsProvider>
        </SQLiteProvider>
      </Suspense>
    </SafeAreaProvider>
  );
}

/** Shown if the database can't open, so the teacher sees a message instead of a blank screen. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // Web version only: a screen from an older Unisdek after an update. Reload into the new one.
  const olderVersion = isFromOlderVersion(error);
  const [reloading] = useState(() => olderVersion && openNewestVersion());
  if (reloading) return <LoadingView />;
  if (olderVersion) {
    return (
      <ErrorView
        message="Unisdek has been updated. Tap Try again to open the new version."
        onRetry={() => window.location.reload()}
      />
    );
  }
  return <ErrorView message={friendlyError(error)} onRetry={retry} />;
}

function RootNavigator() {
  const { settings, error, reload } = useSettings();
  const db = useSQLiteContext();
  // Piles left half read (the app closed) carry on as soon as the app opens.
  useEffect(() => {
    if (settings) kickPiles(db, settings);
  }, [db, settings]);
  if (error) return <ErrorView message={friendlyError(error)} onRetry={reload} />;
  if (!settings) return <LoadingView />;
  const ready = settings.setUpDone;

  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text, fontWeight: '700' },
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.bg },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      {/* First open: a short welcome, then straight to the app. */}
      <Stack.Protected guard={!ready}>
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
      </Stack.Protected>

      <Stack.Protected guard={ready}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="classes/index" options={{ title: 'Your classes' }} />
        <Stack.Screen name="classes/[id]" options={{ title: 'Class' }} />
        <Stack.Screen name="classes/import" options={{ title: 'Add a class list', presentation: 'modal' }} />
        <Stack.Screen name="exams/new" options={{ title: 'New exam', presentation: 'modal' }} />
        <Stack.Screen name="exams/[id]/index" options={{ title: 'Exam' }} />
        <Stack.Screen name="exams/[id]/edit" options={{ title: 'Edit exam' }} />
        <Stack.Screen name="exams/[id]/key" options={{ title: 'Answer key' }} />
        <Stack.Screen name="exams/[id]/sheets" options={{ title: 'Answer sheets' }} />
        <Stack.Screen name="exams/[id]/scan" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="exams/[id]/result" options={{ title: 'Result', gestureEnabled: false }} />
        <Stack.Screen name="exams/[id]/scores" options={{ title: 'Scores' }} />
        <Stack.Screen name="exams/[id]/questions" options={{ title: 'Question by question' }} />
        <Stack.Screen name="exams/[id]/pile" options={{ title: 'Scan a pile', presentation: 'modal' }} />
        <Stack.Screen name="piles/[id]" options={{ title: 'Pile' }} />
        <Stack.Screen name="compare" options={{ title: 'Compare exams' }} />
        <Stack.Screen name="students/[name]" options={{ title: 'Student' }} />
        <Stack.Screen name="scripts/[id]" options={{ title: 'Script' }} />
        <Stack.Screen name="waiting" options={{ title: 'Kept for later' }} />
        <Stack.Screen name="about" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}
