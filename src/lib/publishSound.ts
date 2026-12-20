let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Plays a short, pleasant ascending chime when an item goes live on eBay.
 * Uses Web Audio API directly so it requires no external audio files and fails silently if blocked.
 */
export async function playPublishSuccessChime(): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const now = ctx.currentTime + 0.02;
    // Warm C-major 9th arpeggio chime: C5 -> E5 -> G5 -> C6
    const notes: Array<{ freq: number; delay: number; duration: number; gain: number }> = [
      { freq: 523.25, delay: 0.0, duration: 0.24, gain: 0.14 },
      { freq: 659.25, delay: 0.08, duration: 0.26, gain: 0.14 },
      { freq: 783.99, delay: 0.16, duration: 0.3, gain: 0.15 },
      { freq: 1046.5, delay: 0.25, duration: 0.48, gain: 0.16 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, now + note.delay);

      gainNode.gain.setValueAtTime(0.0001, now + note.delay);
      gainNode.gain.linearRampToValueAtTime(note.gain, now + note.delay + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + note.delay + note.duration);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start(now + note.delay);
      osc.stop(now + note.delay + note.duration + 0.02);
    }

    return true;
  } catch {
    return false;
  }
}
