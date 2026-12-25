import { LevelHistory, measureChannels, type LevelReading } from "./gain.ts";

// Separate channels prevent opposite-polarity stereo signals from disappearing
// through the mono downmix performed by a single AnalyserNode.
export class StageMeter {
  readonly input: ChannelSplitterNode;
  private analysers: AnalyserNode[];
  private samples = [new Float32Array(2048), new Float32Array(2048)];
  readonly history = new LevelHistory();
  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createChannelSplitter(2);
    this.analysers = [ctx.createAnalyser(), ctx.createAnalyser()];
    this.analysers.forEach((analyser, channel) => {
      analyser.fftSize = 2048;
      this.input.connect(analyser, channel);
    });
  }
  read(time: number): LevelReading {
    this.analysers.forEach((analyser, index) =>
      analyser.getFloatTimeDomainData(this.samples[index]!),
    );
    // Use the louder channel for RMS (a mono source may leave channel two empty).
    const levels = this.samples.map((samples) => measureChannels([samples]));
    const reading = {
      peakDb: Math.max(...levels.map((level) => level.peakDb)),
      rmsDb: Math.max(...levels.map((level) => level.rmsDb)),
    };
    this.history.push(time, reading);
    return reading;
  }
  dispose() {
    this.input.disconnect();
    this.analysers.forEach((analyser) => analyser.disconnect());
  }
}
