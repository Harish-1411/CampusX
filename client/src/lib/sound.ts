/** A short, soft two-note chime generated with Web Audio (no audio file to ship). Silent where unsupported or still locked by autoplay policy. */
let ctx: AudioContext | null = null;
let lastPlayed = 0;

export function playNotificationSound() {
  const now = Date.now();
  if (now - lastPlayed < 1200) return; // a burst of messages must not become a burst of beeps
  lastPlayed = now;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx!.createOscillator(); const gain = ctx!.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.12 + 0.22);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0 + i * 0.12); osc.stop(t0 + i * 0.12 + 0.25);
    });
  } catch { /* audio is a nicety, never an error */ }
}

export const browserNotificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window;
