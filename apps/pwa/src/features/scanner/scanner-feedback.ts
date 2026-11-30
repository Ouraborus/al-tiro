/**
 * Physical feedback for a scan, so the shopper can keep their eyes on the products: a short
 * vibration (where supported) and a soft beep. An error gets a double buzz and a lower tone.
 * Both are best effort and silent when the platform says no.
 */
let audio: AudioContext | null = null;

export function feedback(kind: 'success' | 'error'): void {
  try {
    navigator.vibrate?.(kind === 'success' ? 35 : [60, 50, 60]);
  } catch {
    // Vibration not allowed (iOS, desktop): the visual card is enough.
  }
  beep(kind === 'success' ? 1046 : 330, kind === 'success' ? 0.07 : 0.16);
}

function beep(frequency: number, seconds: number): void {
  try {
    const Context = globalThis.AudioContext as typeof AudioContext | undefined;
    if (!Context) return;
    audio ??= new Context();
    const now = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    // Quiet, with a fast attack and release so it never clicks.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(now);
    oscillator.stop(now + seconds + 0.02);
  } catch {
    // No audio output available.
  }
}
