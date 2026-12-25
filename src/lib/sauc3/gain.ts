// Sampled stereo peak/RMS guidance. These readings are neither LUFS nor true peak.
export const GAIN_MIN_DB = -36;
export const GAIN_MAX_DB = 24;
export const TARGET_RMS_DB = -18;
export const PEAK_HEADROOM_DB = -3;
export const SILENCE_DB = -65;

export type LevelReading = { peakDb: number; rmsDb: number };
export type LevelWindow = LevelReading & { ready: boolean };
export type GainAdvice = { db: number; limited: boolean; reason: string };

export function sanitizeGain(db: number): number {
  return Number.isFinite(db)
    ? Math.round(Math.min(GAIN_MAX_DB, Math.max(GAIN_MIN_DB, db)) * 10) / 10
    : 0;
}

export function measureChannels(channels: readonly Float32Array[]): LevelReading {
  let peak = 0;
  let energy = 0;
  let count = 0;
  for (const channel of channels) {
    for (const sample of channel) {
      if (!Number.isFinite(sample)) continue;
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
      count++;
    }
  }
  return {
    peakDb: 20 * Math.log10(Math.max(peak, 1e-8)),
    rmsDb: 10 * Math.log10(Math.max(energy / Math.max(1, count), 1e-16)),
  };
}

// A bounded two-second observation window, sampled at most ten times per second.
export class LevelHistory {
  private frames: { time: number; reading: LevelReading }[] = [];
  reset() {
    this.frames = [];
  }
  push(time: number, reading: LevelReading): LevelWindow {
    let last = this.frames.at(-1);
    if (last && (time < last.time || time - last.time > 0.3)) {
      this.reset();
      last = undefined;
    }
    if (!last || time - last.time >= 0.09) this.frames.push({ time, reading });
    this.frames = this.frames.filter((frame) => time - frame.time <= 2);
    return this.value(time);
  }
  value(time: number): LevelWindow {
    const frames = this.frames;
    const last = frames.at(-1);
    const active = frames.filter((frame) => frame.reading.rmsDb > SILENCE_DB);
    const ready =
      !!last &&
      time - last.time < 0.25 &&
      frames.length >= 12 &&
      last.time - frames[0]!.time >= 1.4 &&
      active.length >= frames.length * 0.6 &&
      last.reading.rmsDb > SILENCE_DB;
    const energy =
      frames.reduce((sum, frame) => sum + 10 ** (frame.reading.rmsDb / 10), 0) /
      Math.max(1, frames.length);
    return {
      ready,
      peakDb: Math.max(-160, ...frames.map((frame) => frame.reading.peakDb)),
      rmsDb: 10 * Math.log10(Math.max(1e-16, energy)),
    };
  }
}

export function recommendGain(input: LevelWindow, targetRms = TARGET_RMS_DB): GainAdvice | null {
  if (
    !input.ready ||
    !Number.isFinite(input.peakDb) ||
    !Number.isFinite(input.rmsDb) ||
    input.rmsDb <= SILENCE_DB
  )
    return null;
  return boundedAdvice(input, targetRms - input.rmsDb, "Target −18 dBFS RMS");
}

export function matchGain(input: LevelWindow, reference: LevelWindow): GainAdvice | null {
  if (
    !input.ready ||
    !reference.ready ||
    input.rmsDb <= SILENCE_DB ||
    reference.rmsDb <= SILENCE_DB ||
    !Number.isFinite(input.peakDb) ||
    !Number.isFinite(input.rmsDb) ||
    !Number.isFinite(reference.rmsDb)
  )
    return null;
  return boundedAdvice(input, reference.rmsDb - input.rmsDb, "Match previous stage input RMS");
}

function boundedAdvice(input: LevelWindow, desired: number, reason: string): GainAdvice {
  const safe = Math.min(desired, PEAK_HEADROOM_DB - input.peakDb);
  // Floor rounding keeps the recommended peak at or below the sampled ceiling.
  const db = sanitizeGain(Math.floor(safe * 10 + 1e-8) / 10);
  const limited = Math.abs(db - desired) > 0.11;
  return {
    db,
    limited,
    reason: limited ? `${reason}; constrained by −3 dBFS sampled peak or gain range` : reason,
  };
}
