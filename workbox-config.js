// The web version's service worker (Workbox), made after `expo export -p web`: it keeps every
// file of the app, so Unidesc opens and marks Unidesc sheets with no internet.
module.exports = {
  globDirectory: 'dist/',
  globPatterns: ['**/*.{js,html,css,ttf,ico,json,png,jpg,svg,wasm}'],
  // Only the Ionicons font is used; the other icon fonts that come with @expo/vector-icons are left out.
  globIgnores: ['sw.js', 'workbox-*.js', 'metadata.json', '**/vector-icons/**/Fonts/!(Ionicons)*.ttf'],
  swDest: 'dist/sw.js',
  // The JavaScript bundle and the database engine are bigger than Workbox's default limit.
  maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
  // One page app: every address opens index.html (offline too).
  navigateFallback: '/index.html',
  // A new version takes over as soon as it has downloaded.
  skipWaiting: true,
  clientsClaim: true,
  cleanupOutdatedCaches: true,
};
