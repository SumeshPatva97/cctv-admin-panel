import { ensureCameraStreams, stackStatus } from './lab';

/** Before the first test: every fake-camera stream is being published (see `ensureCameraStreams`). */
export default async function globalSetup(): Promise<void> {
  if (!stackStatus().up) return;
  const started = await ensureCameraStreams();
  if (started.length > 0) console.log(`camera-real: restarted fake camera stream(s): ${started.join(', ')}`);
}
