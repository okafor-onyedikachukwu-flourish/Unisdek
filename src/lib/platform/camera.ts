/**
 * On Android the camera already takes full-size photos with the phone's own camera (scan.tsx
 * picks a size bigger than the reader ever uses), so there is nothing to sharpen here.
 * The web version does more in camera.web.ts.
 */
import type { CameraView } from 'expo-camera';

export async function sharpenCamera(): Promise<void> {}

/** Takes the script's photo with the phone's camera. */
export function takeSharpPhoto(camera: CameraView, quality: number) {
  return camera.takePictureAsync({ quality });
}
