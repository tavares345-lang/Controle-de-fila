const SOUND_STORAGE_KEY = 'cootramo_sound_enabled';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

export function isSoundEnabled(): boolean {
  try {
    const val = window.localStorage.getItem(SOUND_STORAGE_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabledPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

function playTone(freq: number, startOffsetSec: number, durationSec: number, peakGain: number, type: OscillatorType = 'sine'): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/** Pleasant three-note chime when it is the driver's turn or the unit encaixa */
export function playTurnAlertSound(): void {
  if (!isSoundEnabled()) return;
  try {
    playTone(587.33, 0, 0.16, 0.14, 'triangle'); // D5
    playTone(739.99, 0.12, 0.18, 0.14, 'triangle'); // F#5
    playTone(880.0, 0.24, 0.28, 0.16, 'sine'); // A5
  } catch {
    // Ignore audio errors when blocked by browser autoplay policy
  }
}

/** Subtle notification ping for general queue status changes */
export function playQueueChangeSound(): void {
  if (!isSoundEnabled()) return;
  try {
    playTone(523.25, 0, 0.14, 0.08, 'sine'); // C5
    playTone(659.25, 0.09, 0.16, 0.08, 'sine'); // E5
  } catch {
    // Ignore audio errors
  }
}
