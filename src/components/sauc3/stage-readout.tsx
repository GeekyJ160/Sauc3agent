import { useEffect, useState } from "react";
import { engine, type StageSnap } from "@/lib/sauc3/engine";
import { fmtDb, type ModuleDef, type TrackId } from "@/lib/sauc3/model";
import { type GainAdvice } from "@/lib/sauc3/gain";
import { useSession } from "@/lib/sauc3/store";
import { MeterBar } from "@/components/sauc3/controls";

type Reading = { snap?: StageSnap; stage: GainAdvice | null; match: GainAdvice | null };
export function StageReadout({ trackId, module }: { trackId: TrackId; module: ModuleDef }) {
  const [reading, setReading] = useState<Reading>({ stage: null, match: null });
  useEffect(() => {
    const poll = () => {
      const snap = engine.stageMeters(trackId).find((stage) => stage.id === module.id);
      setReading({
        snap,
        stage: engine.gainAdvice(trackId, module.id, "stage"),
        match: engine.gainAdvice(trackId, module.id, "match"),
      });
    };
    poll();
    const timer = window.setInterval(poll, 120);
    return () => window.clearInterval(timer);
  }, [trackId, module.id]);

  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs text-muted">
      <p>Sampled stereo peak / RMS · dBFS · louder channel</p>
      {(["input", "output"] as const).map((side) => {
        const level = reading.snap?.[side];
        const peak = level?.peakDb ?? -160;
        return (
          <div key={side} className="space-y-1">
            <div className="flex flex-wrap justify-between gap-2 font-mono-num">
              <span>{side === "input" ? "IN" : "OUT"}</span>
              <span className={peak >= 0 ? "text-clip" : "text-fg"}>
                Peak {fmtDb(peak)} / RMS {fmtDb(level?.rmsDb ?? -160)}
                {peak >= 0 ? " · CLIP" : ""}
              </span>
            </div>
            <MeterBar db={peak} clip={peak >= 0} />
          </div>
        );
      })}
      {module.kind === "gain" ? (
        <>
          <p>
            Play at least 1.5 seconds of representative audio. Guidance uses a rolling two-second
            window and −3 dBFS sampled peak headroom; it cannot repair upstream clipping.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!module.enabled || !reading.stage}
              title={reading.stage?.reason}
              className="min-h-11 rounded-well bg-inset px-3 text-sm text-fg disabled:opacity-40"
              onClick={() => useSession.getState().applyGainAdvice(module.id, "stage")}
            >
              {reading.stage
                ? `Apply suggestion ${fmtDb(reading.stage.db)} dB`
                : "Waiting for signal"}
            </button>
            <button
              type="button"
              disabled={!module.enabled || !reading.match}
              title={reading.match?.reason}
              className="min-h-11 rounded-well bg-inset px-3 text-sm text-fg disabled:opacity-40"
              onClick={() => useSession.getState().applyGainAdvice(module.id, "match")}
            >
              {reading.match
                ? `Match previous input ${fmtDb(reading.match.db)} dB`
                : "Match previous input"}
            </button>
            <button
              type="button"
              className="min-h-11 rounded-well bg-inset px-3 text-sm text-fg"
              onClick={() => useSession.getState().setParam(module.id, "gainDb", 0)}
            >
              Unity · 0 dB
            </button>
          </div>
          {reading.stage?.limited || reading.match?.limited ? (
            <p className="text-fg">Headroom or gain range limits the requested level.</p>
          ) : null}
          <p>
            Match sets this gain to the preceding enabled stage’s input RMS. Both actions set an
            absolute gain and require a click.
          </p>
        </>
      ) : null}
    </div>
  );
}
