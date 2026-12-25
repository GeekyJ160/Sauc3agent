# SAUC3 browser audio verification — actual results

Date: December 24, 2026 (America/Chicago).
Target: [Sauc3agent PR #1](https://github.com/GeekyJ160/Sauc3agent/pull/1),
draft head `b2b80668d6bd8dcaf6467aa02c20c29ffa02d275`.

## Outcome

Built a separate real-browser verification suite and Windows device/listening
harness. **No browser DSP or physical-device pass is claimed.** Execution of
those checks is blocked here. The existing 11 focused tests and 8 new fixture/
dry-analysis tests passed, as did typechecking, targeted lint and production build.

GitHub is unchanged. No commit was pushed, PR updated, external message sent,
dependency purchased, merge performed, or deployment started. The PR should remain
a draft until native browser and Windows hardware evidence is available.

## Source identity and scope

The GitHub connector confirmed the draft PR head above. The local starting source
was checked against GitHub's complete recursive tree: **265 of 265 file blob
hashes matched**, with no mismatches. Existing local work was left in place; the
verification changes were developed in a separate checkout. A local baseline
commit was used only to generate a clean patch, and was never pushed.

Changed files: package scripts, one ignore entry, the browser verification runner,
diagnostic fixtures, test harness, Windows manual page, Node fixture tests, and
verification documentation. No application source or dependency declarations were
changed. The lockfile is unchanged. Generated application build output is excluded
from the patch.

## Executed checks

| Check | Actual outcome | What it establishes |
| --- | --- | --- |
| `npm run test:sauc3` | PASS — 11/11 | Existing logic and simulated graph/lifecycle regression tests; no native audio claim. |
| `npm run test:audio:fixtures` | PASS — 8/8 | Distinct stereo calibration bytes, opposite-polarity/silence fixtures, 16-bit WAV interleaving, sample-rate metadata, and dry root-analysis fixtures at 44.1/48 kHz. |
| `npm run typecheck` | PASS | Existing TypeScript project checks. The new JavaScript test directory is outside tsconfig's source inclusion. |
| Targeted ESLint on all new JavaScript/MJS files | PASS | New runner, harness, manual controls, fixtures and fixture tests lint cleanly. |
| JavaScript syntax checks | PASS | New runner and browser module syntax accepted. |
| Harness production bundle | PASS | Existing Vite builds a self-contained test bundle from production engine source, including an explicit production NODE_ENV definition for bundled React/Zustand imports. |
| Bundle module initialization | PASS in Node with minimal DOM shim | Entry point and run-button handler initialize; **not a browser render or DSP test**. No fake AudioContext is supplied. |
| `npm run build` | PASS | Full app build completes. Database migration reports DATABASE_URL unset and is skipped. Existing bundler directive warnings appear. Nothing was deployed. |
| Manual diagnostic HTTP server | Starts successfully | Loopback server serves only the harness HTML/JavaScript; this does not establish browser rendering. |
| `npm run test:audio:browser` | BLOCKED; nonzero exit with JSON report | Browser executable missing. **0 of 14 browser cases executed.** |

Environment: Linux x64, Node 24.24.0. Existing installed packages were reused;
Playwright is 1.64.0 (the package.json range starts at 1.62.0). The run report records exact SHA-256 hashes of the engine,
gain/meter, store, presets, model, prompt and analysis sources.

## Observed browser blockers

- The existing `/usr/bin/chromium` launcher points to an absent native browser
  binary. A direct launch exits with executable-not-found.
- Playwright's default Chromium headless shell is also absent.
- `playwright install chromium` could not download the official build: the
  environment returned HTTP 403. No paid provider or dependency was used.
- A separate cloud browser could not connect to the local test server; its
  browser policy also prevented observing the resulting error page. That route
  was stopped. No browser controls or policy restrictions were bypassed.

The machine-readable blocked run is included as `evidence/browser-results.json`
in the review bundle. It must not be interpreted as a completed browser suite.

## Built checks awaiting native browser execution

**14 cases**, using real OfflineAudioContext and live AudioContext rather than
simulated AudioNodes or fixed analyser values:

- Both stereo channels at 44.1 and 48 kHz: gain accuracy, opposing gains,
  unity, bypass, removal, empty-rack reconnection and repeated synchronization.
- Reordering across a compressor in the same graph, checked against independently
  rendered reference output. Two gains alone would not prove order because they
  commute.
- Native stage meters for independent stereo, opposite polarity, left-only and
  right-only signals, including bypassed stages.
- Live compressor RMS matching, −18 dBFS RMS targeting, no automatic application,
  observation readiness, invalidation, stale readings and stopped transport.
- Silence rejection and sampled peak-headroom constraints with deterministic
  calibration pulses.
- Browser treatment serialization/hydration/recall with repeated gain instances,
  unique IDs, bypass/order/params, an audio-output check, and legacy preset recall.
- Native stereo WAV import and dry pitch-class/key-analysis invariance across
  insert edits, plus silence rejection. Isolated pitches do not establish a
  reliable major/minor musical key or real-world song-key accuracy.

Numerical tolerances and execution commands are in
`browser-audio-verification.md`. They are designed acceptance thresholds,
**not measurements obtained from this environment**. First execution may expose
browser-specific failures or harness issues; investigate them before claiming
support or widening tolerances.

## Unperformed device and product checks

| Check | Status |
| --- | --- |
| Browser DSP suite in installed Windows Edge | NOT RUN |
| Browser DSP suite in installed Windows Chrome | NOT RUN |
| Real Windows microphone permission / denial / retry | NOT RUN |
| Real capture, decode, resource release and replay | NOT RUN |
| Physical left/right output identity and listening quality | NOT RUN |
| UI bypass / reorder / level-match / treatment recall | NOT RUN |
| Real vocal key-analysis behavior | NOT RUN |
| Device sample rates, Bluetooth/interface latency and dropouts | NOT RUN |
| Development and production app browser rendering | NOT RUN |
| Click-free parameter/topology transitions | NOT RUN; steady-state DSP tests do not certify this |

The Windows protocol and local controls are provided in the companion guide.
Operator-entered PASS/FAIL is exported separately from automated measurements.
No Windows device access or listening session occurred in this Linux environment.

## Proposed GitHub action requiring explicit approval

Commit only this verification patch to the existing PR #1 branch, preserving draft
status. Do not merge, deploy, add paid dependencies, create a workflow, or change
the engine. The result documentation must continue to disclose the unrun checks.
No GitHub action has been taken.
