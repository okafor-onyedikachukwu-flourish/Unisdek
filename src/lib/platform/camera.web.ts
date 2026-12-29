/**
 * The browser's camera, made as sharp as it can be.
 *
 * expo-camera asks the browser for no size, so the camera starts at its default, usually
 * 640 × 480: grainy on a laptop screen, and small photos for the reader. Here the camera is asked
 * for the most it offers (up to 4K), with continuous focus, exposure and white balance. Each
 * script is then taken as a real still photo (Chrome's ImageCapture: the camera's own photo
 * pipeline, at full size), not a frame of the video, and kept at a size that still marks quickly.
 */
import type { CameraView } from 'expo-camera';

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
    const scale = Math.min(1, KEEP_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { uri: canvas.toDataURL('image/jpeg', quality), width: canvas.width, height: canvas.height };
  } finally {
    image.close();
  }
}

/** Takes the script's photo: a still photo where the browser can, otherwise a frame of the video. */
export async function takeSharpPhoto(camera: CameraView, quality: number): Promise<Photo | undefined> {
  const live = liveCamera();
  if (live) {
    try {
      const photo = await withTimeout(stillPhoto(live.video, live.track, quality), 6000);
      if (photo) return photo;
    } catch {
      // Fall back to a frame of the video below.
    }
  }
  return camera.takePictureAsync({ quality, imageType: 'jpg' });
}
