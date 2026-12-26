// Metro (the app's bundler). Two additions for the web version (the PWA):
// - expo-sqlite runs on the web as WebAssembly, so .wasm files are bundled, and it needs the
//   COOP/COEP headers (the production host sets them too: see vercel.json).
// - expo-file-system has no web version, so the web build uses Unisdek's own browser file store
//   (src/web/fileSystem.ts), which keeps the same API.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.resolver.assetExts.push('wasm');

const webShims = {
  'expo-file-system': path.resolve(__dirname, 'src/web/fileSystem.ts'),
  'expo-file-system/legacy': path.resolve(__dirname, 'src/web/fileSystemLegacy.ts'),
};
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && webShims[moduleName]) return { type: 'sourceFile', filePath: webShims[moduleName] };
  return resolveRequest ? resolveRequest(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  return middleware(req, res, next);
};

module.exports = config;
