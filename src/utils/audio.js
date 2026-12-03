/**
 * 輕量化原生 Web Audio 合成器 (audio.js)
 * 零外部音效檔依賴，採用振盪器 (OscillatorNode) 合成清脆愉悅的鳥鳴與提醒聲
 */

const DEFAULT_SOUND_VOLUME = 70;

function resolveEffectiveVolume(baseVolume = 0.25, soundVolume = DEFAULT_SOUND_VOLUME) {
  const raw = Number(soundVolume);
  const pct = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : DEFAULT_SOUND_VOLUME;
  if (pct <= 0) return 0;
  // 70% 對應原本預設音量，100% 適度增強且上限保護不爆音
  return Math.min(0.5, baseVolume * (pct / 70));
}

function playAlarmChirp(volume = 0.25, soundVolume = DEFAULT_SOUND_VOLUME) {
  try {
    const effectiveVolume = resolveEffectiveVolume(volume, soundVolume);
    if (effectiveVolume <= 0) return;
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // 愉悅清脆的雙音階 (880Hz -> 1320Hz -> 1760Hz)
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(1760, now + 0.22);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(effectiveVolume, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.32);

    setTimeout(() => {
      try { ctx.close(); } catch {}
    }, 500);
  } catch {}
}

function playReliefChirp(volume = 0.2, soundVolume = DEFAULT_SOUND_VOLUME) {
  try {
    const effectiveVolume = resolveEffectiveVolume(volume, soundVolume);
    if (effectiveVolume <= 0) return;
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    // 柔和放鬆的滑音 (1320Hz -> 880Hz)
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.25);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(effectiveVolume, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.35);

    setTimeout(() => {
      try { ctx.close(); } catch {}
    }, 500);
  } catch {}
}

function playHourlyChime(volume = 0.18, soundVolume = DEFAULT_SOUND_VOLUME) {
  try {
    const effectiveVolume = resolveEffectiveVolume(volume, soundVolume);
    if (effectiveVolume <= 0) return;
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // 柔和清脆的雙音整點鐘聲 (C6 1046.5Hz -> E6 1318.5Hz)
    const notes = [
      { freq: 1046.5, start: 0, dur: 0.24 },
      { freq: 1318.5, start: 0.22, dur: 0.38 }
    ];

    notes.forEach(({ freq, start, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);

      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.linearRampToValueAtTime(effectiveVolume, now + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur);
    });

    setTimeout(() => {
      try { ctx.close(); } catch {}
    }, 800);
  } catch {}
}

module.exports = {
  DEFAULT_SOUND_VOLUME,
  resolveEffectiveVolume,
  playAlarmChirp,
  playReliefChirp,
  playHourlyChime
};
