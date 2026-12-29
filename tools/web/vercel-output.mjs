// On Vercel only (VERCEL=1): hands the finished web build to Vercel in its own Build Output API
// layout (.vercel/output), with the headers and page routing built in. Vercel then deploys it as
// it is, whatever the project's Output Directory or framework settings say.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

if (!process.env.VERCEL) process.exit(0);

const out = '.vercel/output';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('dist', `${out}/static`, { recursive: true });

const headers = {
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '/sw.js', headers: { ...headers, 'Cache-Control': 'no-cache' }, continue: true },
        { src: '/(.*)', headers, continue: true },
        { handle: 'filesystem' },
        // A piece of the app that isn't here (one from an older version) is "not found", never
        // the app's page: given the page, the browser would run it as code and fail confusingly.
        { src: '/_expo/(.*)', status: 404 },
        // One page app: every other address opens the app.
        { src: '/(.*)', dest: '/index.html' },
      ],
    },
    null,
    2,
  ) + '\n',
);
console.log(`Vercel output written to ${out}`);
