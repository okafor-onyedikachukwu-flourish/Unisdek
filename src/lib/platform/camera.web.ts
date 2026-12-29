/**
 * The browser's camera, made as sharp as it can be.
 *
 * expo-camera asks the browser for no size, so the camera starts at its default, usually
 * 640 × 480: grainy on a laptop screen, and small photos for the reader. Here the camera is asked
 * for the most it offers (up to 4K), with continuous focus, exposure and white balance. Each
 * script is then taken as a real still photo (Chrome's ImageCapture: the camera's own photo
 * pipeline, at full size), not a frame of the video, and kept at a size that still marks quickly.
 * In dim light the camera is brightened as it runs; in real darkness a night view averages frames
 * to cancel the grain (nightView.web.ts), and dark photos are lifted before reading.
 */
import type { CameraView } from 'expo-camera';
import { startNightView, type NightView } from './nightView.web';

/** Most the live picture is asked for: 4K is the most phones and webcams give a browser. */
const MOST = { width: 3840, height: 2160 };
/** When the camera can't say what it offers, ask for this. */
const FALLBACK = { width: 2560, height: 1440 };
/** Longest side of the still photo the camera is asked for (12 megapixels). */
const MOST_PHOTO_SIDE = 4032;
/** Photos are kept at this many pixels on the longest side: more than the reader ever uses. */
const KEEP_SIDE = 2560;

const sharpened = new WeakSet<MediaStreamTrack>();

type Range = { max?: number };
type StillCamera = {
  getPhotoCapabilities(): Promise<{ imageWidth?: Range; imageHeight?: Range }>;
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
};
type StillCameraClass = new (track: MediaStreamTrack) => StillCamera;
type Photo = { uri: string; width: number; height: number };

/** The camera on screen: the newest video showing a live stream. */
function liveCamera(): { video: HTMLVideoElement; track: MediaStreamTrack } | null {
  const videos = Array.from(document.querySelectorAll('video')).reverse();
  for (const video of videos) {
    const stream = video.srcObject;
    if (stream instanceof MediaStream) {
      const track = stream.getVideoTracks().find((t) => t.readyState === 'live');
      if (track) return { video, track };
    }
  }
  return null;
}

/** A size asked for before the camera's first frame is quietly ignored, so wait for that frame. */
function firstFrame(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('loadeddata', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 4000);
    video.addEventListener('loadeddata', done);
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([work, wait(ms).then(() => null)]);
}

export async function sharpenCamera(): Promise<void> {
  const camera = liveCamera();
  if (!camera || sharpened.has(camera.track)) return;
  const { video, track } = camera;
  sharpened.add(track);
  // Laptop webcams count as front cameras, so expo-camera mirrors their picture like a selfie and
  // the sheet's writing reads backwards. Photos are never mirrored: show the page as it is.
  video.style.setProperty('transform', 'none', 'important');

  const caps = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
  const offered = (key: 'width' | 'height') => (caps[key] as Range | undefined)?.max;
  const want = {
    width: Math.min(offered('width') ?? FALLBACK.width, MOST.width),
    height: Math.min(offered('height') ?? FALLBACK.height, MOST.height),
  };
  const size: MediaTrackConstraints = { width: { ideal: want.width }, height: { ideal: want.height } };

  // expo-camera sends its own settings later (for the torch, say). Some browsers replace the
  // whole set each time: keep the size in every one, or the camera drops back to 640 × 480.
  const apply = track.applyConstraints.bind(track);
  track.applyConstraints = (constraints?: MediaTrackConstraints) => apply({ ...size, ...constraints });

  await firstFrame(video);
  // The size on its own: in Chrome, a request that also sets focus or exposure ignores the size.
  for (let attempt = 0; attempt < 3; attempt++) {
    await track.applyConstraints({}).catch(() => undefined);
    await wait(500);
    if (track.readyState !== 'live' || (track.getSettings().width ?? 0) >= want.width) break;
  }

  // Then keep focus, exposure and white balance adjusting by themselves, where the camera can.
  const steady: Record<string, string> = {};
  for (const key of ['focusMode', 'exposureMode', 'whiteBalanceMode']) {
    const modes = caps[key];
    if (Array.isArray(modes) && modes.includes('continuous')) steady[key] = 'continuous';
  }
  if (Object.keys(steady).length) {
    await track.applyConstraints({ advanced: [steady as MediaTrackConstraintSet] }).catch(() => undefined);
  }
  keepBright(video, track, caps);
}

/** The night view running now, if any, with the light level of the picture under it. */
let night: { track: MediaStreamTrack; view: NightView; bright: number } | null = null;

/**
 * Light in the middle of the picture, where the sheet goes (0–255): the middle value, which a
 * bright window can't pull up as an average would, and the bright end (95th percentile).
 */
function middleLight(video: HTMLVideoElement, canvas: HTMLCanvasElement): { middle: number; bright: number } | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !video.videoWidth) return null;
  const sx = video.videoWidth / 4;
  const sy = video.videoHeight / 4;
  ctx.drawImage(video, sx, sy, video.videoWidth / 2, video.videoHeight / 2, 0, 0, canvas.width, canvas.height);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const levels: number[] = [];
  for (let i = 0; i < px.length; i += 4) levels.push((px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8);
  levels.sort((x, y) => x - y);
  return { middle: levels[levels.length >> 1], bright: levels[Math.floor(levels.length * 0.95)] };
}

/** The curve strength that shows a picture whose middle is at `m` (0–1) at 42% brightness. */
function curveFor(m: number): number {
  const show = (g: number) => (1 - Math.exp(-g * m)) / (1 - Math.exp(-g));
  if (m >= 0.42) return 0;
  let lo = 0.01;
  let hi = 60;
  for (let i = 0; i < 30; i++) {
    const g = (lo + hi) / 2;
    if (show(g) < 0.42) lo = g;
    else hi = g;
  }
  return (lo + hi) / 2;
}

const DARK = 85;
const BRIGHT = 170;
/** Below this the night view starts; above NIGHT_OFF (three times running) it stops. */
const NIGHT_ON = 60;
const NIGHT_OFF = 95;

/**
 * In a dim room, or with a window behind the page, the picture is too dark to aim and to read.
 * Every 0.6 seconds this measures the middle of the picture. While it is dark it raises the
 * camera's exposure (or, failing that, its brightness) towards the most the camera allows, and in
 * real darkness it turns on the night view (nightView.web.ts): frames averaged to cancel the grain
 * and dark tones lifted. Photos taken then come from the night view too (takeSharpPhoto).
 */
function keepBright(video: HTMLVideoElement, track: MediaStreamTrack, caps: Record<string, unknown>) {
  type Control = { min: number; max: number; step?: number };
  const pick = (['exposureCompensation', 'brightness'] as const).find((k) => {
    const c = caps[k] as Control | undefined;
    return c && typeof c.min === 'number' && typeof c.max === 'number' && c.max > c.min;
  });
  const control = pick ? (caps[pick] as Control) : null;
  const settings = track.getSettings() as Record<string, unknown>;
  const start = pick && typeof settings[pick] === 'number' ? (settings[pick] as number) : 0;
  let value = control ? Math.min(Math.max(start, control.min), control.max) : 0;
  const stride = control ? Math.max(control.step ?? 0, (control.max - control.min) / 6) : 0;
  let curve = 0;
  let lightTicks = 0;
  let lift = 1;
  let noWebGl = false;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;

  const stopNight = () => {
    if (night?.track === track) {
      night.view.stop();
      night = null;
    }
    video.style.opacity = '';
  };

  const timer = setInterval(() => {
    if (track.readyState !== 'live' || !video.isConnected) {
      clearInterval(timer);
      stopNight();
      return;
    }
    if (document.hidden) return;
    const light = middleLight(video, canvas);
    if (!light) return;
    const { middle, bright } = light;

    // 1. The camera's own exposure: real light, so it comes first.
    if (control && pick) {
      let next = value;
      if (middle < DARK && value < control.max) next = Math.min(control.max, value + stride);
      else if (middle > BRIGHT && value > start) next = Math.max(start, value - stride);
      if (next !== value) {
        value = next;
        void track.applyConstraints({ advanced: [{ [pick]: next } as MediaTrackConstraintSet] }).catch(() => undefined);
      }
    }

    // 2. Real darkness: the night view.
    lightTicks = middle > NIGHT_OFF ? lightTicks + 1 : 0;
    if (night?.track === track && (lightTicks >= 3 || !night.view.fits())) stopNight();
    if (middle < NIGHT_ON && night?.track !== track && !noWebGl) {
      const view = startNightView(video);
      if (view) {
        night = { track, view, bright };
        curve = 0;
      } else noWebGl = true;
    }
    if (night?.track === track) {
      curve = curve * 0.5 + curveFor(Math.max(middle, 2) / 255) * 0.5;
      // How many frames are averaged: about 19 in real darkness, about 6 in dim light.
      night.view.set(curve, middle < 25 ? 0.9 : 0.7);
      night.bright = bright;
      video.style.opacity = '0';
      return;
    }

    // 3. No WebGL: brighten the preview evenly, as far as 4 times.
    const want = noWebGl && middle < DARK ? Math.min(4, 120 / Math.max(middle, 8)) : 1;
    const next = lift * 0.5 + want * 0.5;
    if (Math.abs(next - lift) > 0.02) {
      lift = next;
      video.style.filter = lift > 1.03 ? `brightness(${lift.toFixed(2)}) contrast(1.08)` : '';
    }
  }, 600);
}

/**
 * Lifts a dark or flat photo so its darkest ink is near black and its paper near white, the same
 * for red, green and blue (colours stay true). Photos whose middle already uses most of the range
 * are left as they are.
 */
function brightenPhoto(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  // Judged on the middle, where the sheet is, as the live picture is (a window at the edge
  // would otherwise make a dark sheet look fine).
  const hist = new Uint32Array(256);
  const every = Math.max(1, Math.round(Math.sqrt((width * height) / 4 / 200_000)));
  let n = 0;
  for (let y = height >> 2; y < (height * 3) >> 2; y += every) {
    for (let x = width >> 2; x < (width * 3) >> 2; x += every) {
      const i = (y * width + x) * 4;
      hist[(px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8]++;
      n++;
    }
  }
  const at = (share: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += hist[v]) >= share * n) return v;
    return 255;
  };
  const lo = at(0.01);
  const hi = at(0.99);
  if ((hi - lo >= 170 && hi >= 170) || hi - lo < 24) return; // already good, or nothing on it
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = ((v - lo) * 255) / (hi - lo);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = lut[px[i]];
    px[i + 1] = lut[px[i + 1]];
    px[i + 2] = lut[px[i + 2]];
  }
  ctx.putImageData(image, 0, 0);
}

/** Draws a picture into a JPEG photo of at most KEEP_SIDE pixels, lifting it if it is dark. */
function keepPhoto(source: CanvasImageSource, w: number, h: number, quality: number): Photo | null {
  const scale = Math.min(1, KEEP_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  brightenPhoto(ctx, canvas.width, canvas.height);
  return { uri: canvas.toDataURL('image/jpeg', quality), width: canvas.width, height: canvas.height };
}

/** A real still photo from the camera, at the most it offers, or null if the browser can't. */
async function stillPhoto(video: HTMLVideoElement, track: MediaStreamTrack, quality: number): Promise<Photo | null> {
  const Still = (globalThis as unknown as { ImageCapture?: StillCameraClass }).ImageCapture;
  if (!Still) return null;
  const capture = new Still(track);
  const caps = await capture.getPhotoCapabilities().catch(() => null);
  // The camera's full photo size, but no more than 12 megapixels: 50 MP sensors would only be slow.
  const width = caps?.imageWidth?.max;
  const height = caps?.imageHeight?.max;
  const k = width && height ? Math.min(1, MOST_PHOTO_SIDE / Math.max(width, height)) : 1;
  const blob = await capture.takePhoto(
    width && height ? { imageWidth: Math.round(width * k), imageHeight: Math.round(height * k) } : undefined,
  );
  const image = await createImageBitmap(blob); // upright, as the photo says
  try {
    // Some webcams give a still no bigger than the video: then the video frame is as good.
    if (Math.max(image.width, image.height) < Math.max(video.videoWidth, video.videoHeight)) return null;
    return keepPhoto(image, image.width, image.height, quality);
  } finally {
    image.close();
  }
}

/** Takes the script's photo: a still photo where the browser can, otherwise a frame of the video. */
export async function takeSharpPhoto(camera: CameraView, quality: number): Promise<Photo | undefined> {
  const live = liveCamera();
  // In the dark: the night view's averaged frames, lifted evenly so the sheet's bright end is near white.
  if (live && night?.track === live.track && night.view.fits()) {
    const gain = Math.min(16, Math.max(1, (0.92 * 255) / Math.max(night.bright, 3)));
    const image = night.view.photo(gain);
    if (image) {
      const photo = keepPhoto(image, image.width, image.height, quality);
      if (photo) return photo;
    }
  }
  if (live) {
    try {
      const photo = await withTimeout(stillPhoto(live.video, live.track, quality), 6000);
      if (photo) return photo;
    } catch {
      // Fall back to a frame of the video below.
    }
    const { video } = live;
    if (video.videoWidth) {
      const frame = keepPhoto(video, video.videoWidth, video.videoHeight, quality);
      if (frame) return frame;
    }
  }
  return camera.takePictureAsync({ quality, imageType: 'jpg' });
}
