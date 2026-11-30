import { writeFakeCameraVideo } from './support/fake-camera';

/** Runs once before the browsers start. */
export default function globalSetup(): void {
  writeFakeCameraVideo();
}
