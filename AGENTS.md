# AGENTS.md — Wolf MFD

Write AGENTS.md in English unless it is necessary to use other language.
Each AI Agent can create it's own segment, and only able to rewrite their own segment (Unless user says otherwise).
AI(a) can read other AI's(b) segment and act accordingly, can comment what changed if AI(a) worked on AI(b) instruction; After AI(b) read the comment, AI(b) need to check those work, and change(or delete) their segment's instruction and allow to remove related comment in their segment.
Add important change to this .md and trim outdate information from the AI's own segment.
Avoid any personal data and information in it (names, account names, local paths, tokens, game/user data). User's data must store locally. Use .gitignore when needed to keep personal/local data out of the repository.

---

## Segment: Muse Spark

Last updated: 2026-12-13. Current version: v0.1.41.

### Project goal

Windows desktop companion for Star Citizen, dark holographic style:

- Second-screen Ship MFD / Suit HUD with AUTO switching by `inShip`.
- Flight and activity recorder: legs, aUEC net and hourly earnings, Run Timer,
  event timeline, JSON/CSV export, 30-second atomic auto-flush.
- Graded alerts and voice: GPWS, per-cue toggles, combat focus,
  custom-audio first, system voice fallback.
- Main-screen overlay: transparent when idle; click-through CRITICAL banner
  and edge vignette.
- Five Simulator scenarios for acceptance without the game.
- Website bridge to the user's web dashboard (web = detail, mfd = summary;
  avoid showing the same information in both).

The UI is primarily Traditional Chinese (Hong Kong / Taiwan standard);
code, identifiers, CLI, paths, and technical terms stay in English.
No personal information (user name, local account name) in software,
voice lines, or docs; use `<user>` in example paths.

### Current state

- v0.1.41: website tab whole-window black screen + debug log tool.
  Bounds that (nearly) cover the whole content area are rejected and the
  view is force-hidden (placeholder cannot legitimately touch all window
  edges; top bar + padding always exist); 10s load timeout shows an error
  instead of black; Esc force-hides the view and returns to AUTO; tab
  switches hide first. Settings gains a debug log export
  (`userData/exports/wolf-mfd-debug-<timestamp>.log`: version,
  window/content bounds, raw/applied website bounds, load status, website
  console ring buffer, bridge/gRPC state, dev-server port note; token and
  personal paths redacted to `<user>`) plus open-folder and copy-summary.
  `scripts/dev.mjs` auto-selects a free port 5173-5183 and never connects
  to an old dev server holding 5173 (clear error if all busy). Startup
  cleans simulated history (`cleanSimulatedHistory`: backup
  `sessions.backup-<ts>.json` first, drop all-simulator sessions, strip
  simulator events from real sessions). Tests 238/238, typecheck, build
  passed. Pending real-machine check: website tab renders or shows the
  timeout/error placeholder; export a debug log and send it if still black.
- v0.1.40: website tab black-screen fix. Root cause was not the unmerged
  web branch (the main site exists); the WebContentsView was shown before
  load finished with no failure handling, covering the placeholder with a
  black surface. Now the view stays hidden until `did-finish-load`
  (renderer placeholder shows loading/error), `did-fail-load` auto-retries
  once then reports the error in the placeholder with a reload button,
  background color matches the MFD (`#070B12`), bounds are zoom-corrected
  and clamped to the window content area (DIP already absorbs
  devicePixelRatio; never multiply by DPR), and web console
  warning/error messages are logged (truncated, token-redacted). Load
  state machine + bounds normalization are pure helpers in
  `src/shared/websiteLoad.ts` with unit tests. Also: startup never loads
  simulator data — `simulatorScenario` defaults to null, old settings are
  force-migrated off once (`simulatorDefaultsVersion`), main clears any
  persisted scenario at launch (manual selection is session-only), the
  recorder ignores simulator snapshots, and the bridge never sends
  simulator data (`source=simulator` -> `simulated: true` with empty
  session/hourly/aUEC/contract events/stats and empty `/api/sessions`;
  simulator-marked events are excluded from contract stats and sanitized
  sessions even on a real source). The simulator selector moved from the
  top bar into settings; simulator event buttons show only while the
  simulator is enabled. Tests 233/233, typecheck, build passed.
  Pending real-machine check: website tab loads or shows a readable error
  instead of black, and startup shows no simulator data.
- v0.1.39: this file renamed from the former handoff file, rewritten in
  English, segment rules added at the top. No functional change.
- v0.1.38: blueprint drop reminder (phase 2). web `pushSummary` sends
  `contractBlueprintDrops` (contract -> historically dropped blueprints with
  `found`, inferred by web from Game.log `droppedByContract`; no history =
  no reminder, never invent a drop pool). mfd sanitizes and stores it
  (caps: 200 contracts x 50 blueprints). On contract accept
  (`MISSION_ACCEPTED`, normalized-name match), if any blueprint is not yet
  obtained: one summary chip on the website tab + INFO alert + voice cue
  `blueprint_drop_reminder` (default on, toggleable; `VOICE_LIST.md` now
  53 files). Detail stays in the web blueprint table. Tests 219/219,
  typecheck, build passed; web jsdom mock verified the summary payload.
  Pending real-machine check: accept a contract known to drop a blueprint.
- v0.1.37: contract measured hourly-rate ranking (phase 1; web = detail,
  mfd = summary). mfd reads the language pack directly
  (`src/main/localization.ts`: channel folder derived from the Game.log path,
  read-only `USER.cfg` `g_language` + `data/Localization/<lang>/global.ini`,
  built-in locKeys map `src/shared/contractLocKeys.json`, 317 entries from
  the web catalog / scmdb); translated contract names normalize to the
  English canonical name, translated HUD prefixes are recognized, missing
  pack degrades to the raw name, settings page shows status. Bridge
  `/api/state` adds `contractStats` (`src/shared/contractStats.ts`:
  completions, tagged income, untagged income spread by completion count,
  accept->complete duration estimate, measured rate; `perHour` is null
  without a duration basis). The mfd website tab shows only the top
  measured-rate contract as one line; the detail ranking lives in web
  (branch `wolf-mfd-bridge`, PR #1, not merged; each row can be flagged
  excluded, persisted in localStorage, spread recalculated). Tests 216/216,
  typecheck, build passed; web jsdom mock verified ranking / exclusion
  recalculation / offline zero requests. Pending real-machine checks:
  real language-pack hit rate, web ranking after merge.
- v0.1.36: window/tray icon is the user's GitHub avatar
  (`resources/icon.png` 460x460, `resources/tray.png` 64x64,
  `scripts/fetch-icon.mjs` refetches). Project pushed to private repo
  `cyrus227/wolf-mfd` (snapshot push is text-only; binary icons are not in
  the repo, run fetch-icon after clone).
- Read-only MVP complete. Version is kept in sync in `package.json` and
  `src/shared/version.ts`, enforced by test.
- Stack: Electron 35, Vite, React 19, TypeScript, plain CSS (no Tailwind).
- Real-machine Telemetry connected (2026-12-13, 19 Hz). v0.1.23 rewrote
  `mapGrpcMessage` to the real field paths from public documentation
  (7hills-link `docs/TELEMETRY.md`, 2026-11 LIVE/PTU measurements):
  `actor.vitals` `{current,max}`, `vehicle.state.*`, `flight.instruments`,
  power subsystems, annunciators, gear/vtol enums, FLT_MAX sentinel,
  `inShip` detection; old candidate keys kept as subtree fallback;
  real-shape fixture tests added. AUTO ship switching, gear, subsystems,
  Boost, aUEC, and ship-type detection verified on the real machine.
  Still unverified: every field mapping, `body_temperature` unit
  (assumed degC), hunger/thirst semantics (assumed current/max = satiety
  percent), shield faces shape, power value shape.
- User's local project path:
  `C:\Users\<user>\.gemini\antigravity\scratch\wolf-telemetry-mfd`
  (the old Downloads path no longer exists).
- Second screen is **768x1336 portrait**; Ship MFD / Suit HUD must fill the
  height on one screen without scrolling. The recorder may scroll;
  settings keep scrolling.
- Node.js is installed locally; `node_modules` is installed and Electron was
  repaired manually. **Do not ask the user to delete `node_modules` or
  overwrite the whole project** unless necessary. Prefer patch delivery and
  state exactly which files change. Before starting a new version, remind
  the user to fully quit the old process (tray + launcher console window),
  or the old process / port 5173 keeps serving the old build.

### Hard limits (do not violate)

1. **Read-only mode**: never enable `TriggerAction` / `TriggerGameAction`
   two-way control; the Button Box only shows state. This is an
   undocumented interface with ToS / account risk; warn the user and get
   explicit consent before enabling anything like it.
2. No game-memory injection, no scraping, no reading the game process,
   no client tampering.
3. **Never bundle the `sc_make_proto` script or its generated `.proto`
   into Wolf MFD for distribution**: the script is GPL-3.0 (copying its
   code would infect the project license) and the generated `.proto` is
   CIG schema extracted from `StarCitizen.exe`. The user runs the script
   locally, the `.proto` stays on their machine, its path is set in
   settings, hot-loaded with capability detection; missing proto or failed
   connection degrades explicitly to Simulator — never fake a connection.
   The script was reviewed line by line (371 lines): it only locates the
   game exe and read-only extracts the embedded schema; no network, no
   injection, no game-memory read/write, no admin rights. Extraction
   theoretically touches reverse-engineering clauses; CIG has not
   explicitly authorized it, account risk is low but non-zero, and the
   user was told before enabling.
4. No unauthorized TTS endpoints (e.g. unofficial Edge TTS endpoints) to
   produce voice packs. Voice uses custom-audio (legal offline synthesis
   such as Piper / Windows SAPI) or system `speechSynthesis` fallback.
5. Live Telemetry has no pitch/roll: **never claim a real artificial
   horizon**. Blind-landing help uses heading tape, radar altitude,
   vertical speed, descent trend, and GPWS; Simulator attitude must be
   labelled `SIM ONLY`.
6. Shield face directions are unconfirmed: label A-D only, never
   front/back/left/right. Power shows subsystem on/off only, never fake
   pips. Missing fields show `--` / `N/A`; never invent data. Fields with
   no data must not trigger voice warnings.
7. Before any action that might violate ToS or risk account punishment:
   stop, explain the concrete risk, and offer a compliant alternative.
8. Do not clone an unauthorized third-party voice. ElevenLabs was removed
   from this project at the user's request (2026-12-13) and the API key
   was deleted by the user; do not re-add or use it without asking first
   every time.
9. Do not duplicate sounds the game already plays: cues the game covers
   are default-off (see changelog v0.1.14), and G-force is not displayed
   (the game HUD has it). Heading was likewise removed from Ship MFD
   (v0.1.27).

### Telemetry facts (undocumented API, may change per version)

- 4.10 LIVE: enable with environment variable
  `GRPC_CLIENT_SERVER_ENABLED=true`, port `2942`; no `TriggerGameAction`.
  Shields, hull, Master Mode, VTOL, quantum state, and QT fuel are not
  provided by 4.10.3 LIVE (QT fuel always reads 0 = unknown); the UI marks
  these "4.10.3 not supported" instead of showing fake zeros.
- 5.0 PTU: `USER.cfg` needs `server.game.telemetry.enabled = 1`; shields,
  hull, Master Mode are 5.0 fields; some PTU builds did not start the
  Telemetry service. A PTU `.proto` must be generated from the PTU game;
  the LIVE one is not interchangeable.
- `server.game.telemetry.debug.displayinfo = 1` in `USER.cfg` enables
  `game.debug.shardId` / `shardName`. The connection wizard can write this
  line (backup first, button-authorized only, refuses while the game runs).
  Shard strings look like `pub_ape1a_<build>_090`: display region short
  label only (US / EU / AUS / ASIA) plus `Shard 090`.
- Known fields: speed, fuel, G, altitude, radar altitude, vertical speed,
  heading. No pitch/roll, no full power pips. Altitude in space returns
  FLT_MAX (about 3.4e38) and must be treated as no altitude.
- Game.log version is unreliable (always shows 4.10.0); use SCMDB for the
  patch version, ignore build numbers.
- Overlay requires the game in Borderless mode.

### Architecture and key files

```text
AGENTS.md                          this file
README.md                          user install, acceptance, real-machine guide
VOICE_LIST.md                      custom voice pack spec (English, 53 files)
Start Wolf MFD.bat                 double-click launcher (checks Node/electron)
wolfsc-bridge.js                   web-side bridge snippet (mirrors web repo)
src/main/index.ts                  state hub, IPC, simulator/gRPC/Game.log
src/main/windows.ts                second-screen MFD, overlay, tray, shortcuts
src/main/settingsStore.ts          settings persistence (userData JSON)
src/main/localization.ts           language-pack contract-name normalization
src/main/bridge.ts                 website bridge API: loopback HTTP, CORS
                                   limited to web origin, token, sanitization
src/main/websiteView.ts            website tab WebContentsView: web origin
                                   only, external links to system browser
src/main/externalUrl.ts            http/https-only external URL guard
src/main/shipDataStore.ts          ship dataset: built-in + cache + SCMDB
                                   patch check + remote JSON update
src/main/userCfg.ts                USER.cfg upsert + game-running guard
src/main/greeting.ts               connection greeting gate (once per launch)
src/main/customAudio.ts            custom-audio extension resolution
src/main/systemTts.ts              Windows SAPI offline fallback
src/main/telemetry/grpcClient.ts   external .proto hot-load, capability
                                   detection, backoff reconnect, Hz, mapping
src/main/telemetry/connectionWizard.ts
                                   read-only checks: env var / TCP / .proto
                                   format / gRPC state (never generates proto)
src/main/telemetry/gameLogWatcher.ts
                                   incremental offset watcher, conservative
                                   regex (contract accept/complete/fail/reward)
src/main/engine/alertEngine.ts     thresholds, debounce, cooldown, combat
                                   focus, GPWS, callouts
src/main/engine/vitalsEstimator.ts sliding-window regression, safe-time left
src/main/engine/shipEstimator.ts   fuel endurance / shield ETA / damage rate
                                   / touchdown countdown / braking model
src/main/recorder/sessionStore.ts  session, aUEC, hourly settlement, contract
                                   tagging, Run Timer, auto-flush, export
src/preload/index.ts               safe IPC (contextIsolation, no node)
src/shared/types.ts                shared types and default settings
src/shared/version.ts              single version source
src/shared/simulator.ts            five Simulator scenarios + mock events
src/shared/shipData.ts/.json       dataset schema/validation, ship matching;
                                   built-in deceleration data (198 ships,
                                   patch 4.10.3)
src/shared/contractStats.ts        measured contract hourly-rate computation
src/shared/blueprintReminder.ts    blueprint drop reminder logic
src/shared/websiteLoad.ts          website load state machine + bounds fix
src/shared/contractLocKeys.json    317 contract locKeys (web catalog/scmdb)
src/shared/shard.ts                shard/region parsing and display
src/shared/ecg.ts                  heart-rate ECG waveform (bpm-synced)
src/renderer/mfd/App.tsx           top bar, tabs, Simulator switch
src/renderer/mfd/ShipMfdView.tsx   Ship MFD
src/renderer/mfd/SuitHudView.tsx   Suit HUD
src/renderer/mfd/RecorderView.tsx  flight recorder and Run Timer
src/renderer/mfd/WebsiteView.tsx   website tab UI + bridge summary cards
src/renderer/mfd/SettingsView.tsx  voice / thresholds / connection / overlay
src/renderer/overlay/OverlayApp.tsx CRITICAL overlay
src/renderer/audio/wolfVoiceEngine.ts
                                   voice queue, chime, bandpass filter
src/renderer/styles/wolf.css       dark holo visual system
scripts/dev.mjs                    dev launch (build main/preload+Vite+Electron)
scripts/build-ship-data.mjs        offline dataset rebuild (FleetYards API)
scripts/fetch-icon.mjs             refetch GitHub avatar icon
tests/*.test.ts                    Vitest suite
```

Visual spec: background `#070B12`, primary `#38E8FF`, cold white `#EBF7FF`,
warm orange `#FF9F1C`, critical red `#FF3B30`, clip-path chamfer,
tabular-nums, scanlines.

### Commands

```powershell
npm install
npm run dev
npm test
npm run typecheck
npm run build
npm run package   # electron-builder portable .exe; only when user asks
```

Before delivery run at least `npm test`, typecheck, and `npm run build`,
and report results honestly; never claim a check passed if it was not run.
Do everything verifiable autonomously first; only ask the user for
real-machine confirmation when it is genuinely needed.

### Windows known issues and fixes (hit on the user's machine)

1. Typing `powershell` in the Explorer address bar opens a folder, not the
   program. Right-click empty space in the project folder -> open terminal.
2. npm blocks install scripts (`allowScripts`): approve `electron`,
   `esbuild`, `protobufjs`, `electron-winstaller`, then `npm rebuild` them.
3. Electron may download but extract incompletely (`electron.exe` missing,
   install.js exits 0). Manually expand the cache zip into
   `node_modules\electron\dist` and write `path.txt` containing
   `electron.exe`. `npm install` removes the manually extracted Electron;
   avoid rerunning it unless necessary. Never suggest
   `npm audit fix --force`.
4. `scripts/dev.mjs` uses only local TypeScript/Vite binaries (since
   v0.1.4) and errors clearly if missing; repair with
   `npm install --ignore-scripts`, then confirm `electron.exe` still exists.
5. Old process not fully quit = UI stays on the old version and port 5173
   is held by the old Vite. Quit via tray + close the launcher console;
   if needed `Get-Process electron | Stop-Process -Force` (do not kill
   node processes).

### Braking model assumptions (v0.1.17, tightened since)

- Data: FleetYards public API `https://api.fleetyards.net/v1/models`
  (mass, main/retro acceleration = thruster thrust / mass); patch version
  from SCMDB `https://scmdb.net/data/versions.json` latest LIVE (ignore
  build number; Game.log version is unreliable and banned). Source and
  fetch date are recorded in `src/shared/shipData.json`.
- Coverage: 198/198 flight-ready ships have retro acceleration.
  **Vertical (up) acceleration has no source; `verticalAccelMps2` is null
  everywhere (missing marker, never invented).**
- Effective deceleration = dataset value x 70% safety factor (cargo mass,
  data error, reaction delay). Without vertical data, retro acceleration
  conservatively proxies vertical deceleration and gravity is not deducted
  again; the UI labels this. If a future dataset provides vertical values,
  the model deducts environmental gravity automatically.
- Braking margin seconds = (radar altitude - full-brake height needed) /
  descent rate; height needed = descent rate^2 / (2 x effective decel).
- Warning gates after real-machine false positives (v0.1.24-v0.1.26):
  braking cues only when speed > 50, radar altitude > 50, vertical speed
  < -10, beyond the landing profile (allowed descent = 5 + ra/40), and
  gear not down; margin <= 15s CAUTION, <= 5s CRITICAL. `sink_rate` also
  requires speed > 30 or ra > 30. Extreme dive `pull_up` (vs < -25 and
  ra < 300) always retained.
- Unknown ship / missing data: conservative default 10 m/s^2, labelled.
  Ship type auto-detect (Telemetry class_name normalization + Game.log)
  with manual override in settings.
- Dataset self-update: check SCMDB latest LIVE patch at startup / manually;
  download only if a remote JSON URL is configured, validate schema, cache
  to `userData/ship-data.json`; otherwise just notify. Failure keeps the
  old dataset.

### Website bridge (web / mfd)

- Division of labour: mfd = summary, web = detail; avoid duplicate display.
- mfd website tab embeds `https://cyrus227.github.io/WolfSCTool/`
  (WebContentsView, no preload, sandbox, navigation limited to that origin,
  external links open in the system browser, http/https only).
- Bridge API (`src/main/bridge.ts`): **off by default**; when enabled in
  settings it listens on `127.0.0.1:2943` (loopback only, port adjustable),
  CORS only for the web origin, every endpoint needs a token
  (Bearer / `X-Wolf-Token`, timingSafeEqual), preflight returns
  `Access-Control-Allow-Private-Network: true` for the allowlisted origin.
  `GET /api/state` (shard/region, telemetry, session, hourly, aUEC,
  contract events/stats, flight summary, web-returned summary),
  `GET /api/sessions` (capped), `POST /api/import` (blueprint/item/contract
  summary, whitelist-sanitized, stored in `userData/website-import.json`).
  Responses never contain proto paths, file paths, personal info, or the
  token; nothing is uploaded externally.
- `wolfsc-bridge.js` is the web-side snippet; the mfd tab injects
  apiBase/token automatically, disabling the bridge or rotating the token
  injects a clear-config event. Token is kept in sessionStorage on the web
  side, never localStorage.
- web changes go on branch `wolf-mfd-bridge` (PR #1) and are **never merged
  without the user's permission**.

### Verified

- Real machine: Telemetry connected 17-19 Hz; AUTO ship/on-foot switching,
  gear DOWN, subsystem on/off, H2 fuel, Boost, aUEC balance, ship-type
  detection (Constellation Mk IV Taurus), shard/region display, greeting
  on cold start, ECG bpm scrolling, frameless window controls, launcher
  console closing with the app — all screenshot-confirmed by the user.
- 768x1336 Ship/Suit fill height, one screen, no scrolling (screenshots).
- Overlay white bar gone; overlay covers full screen; version badge visible.
- Voice: English-only output confirmed; engine-off fuel-zero no longer
  announces; high-G speaks the G value and is default-off.
- Simulator five scenarios driven programmatically (cruise, GPWS braking
  two-stage order, combat shield alerts, on-foot hazard oxygen/radiation):
  `tests/qaSimulator.test.ts`.
- Bridge: CORS/token/endpoints/sanitization unit tests plus local HTTP
  checks; web side verified with jsdom + mock bridge (ranking, exclusion
  recalculation, blueprint summary payload, offline zero requests).
- Latest full run: tests 238/238, typecheck, build passed (v0.1.41).

### Unverified / TODO

- [ ] Real language-pack hit rate for contract-name normalization.
- [ ] Website tab on the real machine after v0.1.41: page renders, or the
      timeout/error placeholder replaces the black screen; if still black,
      user exports the debug log from settings for diagnosis.
- [ ] web ranking and blueprint reminder after PR #1 merge + deploy;
      real-browser Private Network Access behaviour.
- [ ] Accept a contract known to drop an unobtained blueprint on the real
      machine: reminder chip + voice.
- [ ] Braking model false-positive rate in a real high-speed dive;
      ship-type auto-detect hit rate.
- [ ] Game.log contract line hit rate: exact complete/fail notification
      wording is not verbatim-confirmed from public sources (accept
      notification and `Awarded N aUEC` are; see `gameLogWatcher.ts` header
      and https://gameglass.gg/games/star-citizen/data ,
      https://schm.naas.games/faq ,
      https://www.starstats.app/docs/log-coverage ). If real lines differ,
      ask the user for de-identified sample lines before adjusting regex.
- [ ] Custom voice pack: user has no custom files yet; 53 files per
      `VOICE_LIST.md` (23 cues + 29 number fragments + `percent`), placed in
      `userData/custom-audio/` (mp3 > wav > ogg), then check number
      concatenation naturalness and duplicate-cue classification.
- [ ] Double-voice overlap fully gone on Windows (continuous warnings,
      preview vs alert).
- [ ] Shield faces A-D real direction mapping (needs evidence, never guess).
- [ ] 5.0 PTU fields (shields/hull/Master Mode) once PTU Telemetry works;
      PTU needs its own generated `.proto`.
- [ ] Manual display selection in settings (currently auto-picks secondary).
- [ ] `npm run package` portable .exe (config kept, never run; only on
      explicit user request).
- [ ] Later phases from the agreed spec (earnings efficiency depth,
      black-box replay) need a fresh grill-me interview before design.

### Delivery rules (user requirements)

- Every release ships an updated `AGENTS.md` in the project root and inside
  the zip, so another AI can take over without the original conversation.
- Zip excludes `node_modules`, `dist`, `out`, `.git`, `.env`,
  `voice-pack-src`, `*.proto`; keep `package-lock.json`.
- **Incremental fixes ship as patch zip only**: changed files with project
  relative paths, extract-overwrite at the project root. Full zip only for
  first delivery or on request. Watch cross-version file dependencies; if
  the user may skip versions, ship a combined patch.
- State which files changed, which checks ran, and what is unverified.
- The user accumulates requests with "pending:" and releases with "go";
  "wait" pauses implementation immediately. Reply in Traditional Chinese,
  extremely concise, no filler; verify objective facts live and cite
  sources; say "不知道" when unknown.

### Changelog (condensed; older detail trimmed)

- v0.1.41 (2026-12-13): whole-window bounds rejection, 10s load timeout,
  Esc force-hide, debug log export, dev-server free-port selection,
  simulated-history cleanup with backup.
- v0.1.40 (2026-12-13): website tab black-screen fix (hidden until
  loaded, one auto-retry, error placeholder, zoom-corrected bounds,
  console logging); startup loads no simulator data and the bridge never
  sends simulator data; see Current state.
- v0.1.39 (2026-12-13): handoff file renamed to `AGENTS.md`, rewritten in
  English with segment rules; references updated. Delete the old handoff
  file after applying this patch.
- v0.1.38 (2026-12-13): blueprint drop reminder (see Current state).
- v0.1.37 (2026-12-13): contract measured hourly-rate ranking + language
  pack normalization (see Current state).
- v0.1.36 (2026-12-13): GitHub avatar icon; pushed to private repo
  `cyrus227/wolf-mfd`.
- v0.1.35 (2026-12-13): bridge bug hunt fixes (3 medium, 4 low): PNA
  preflight header, response caps and numeric clamping, http/https-only
  external URLs, clear-config injection, web poll in-flight guard,
  sessionStorage token, postMessage fallback removed.
- v0.1.34 (2026-12-13): website tab + loopback bridge API (default off,
  token + CORS locked to web origin), `wolfsc-bridge.js` snippet.
- v0.1.33 (2026-12-13): shardId parsed like shardName
  (`[ASIA][Shard 100]`); oxygen thresholds CAUTION 95% / CRITICAL 50%
  with settings migration; shard diagnostics line in settings.
- v0.1.32 (2026-12-13): shard display `[ASIA] [Shard 090]`; region short
  labels only (US/EU/AUS/ASIA), pub/build parts removed.
- v0.1.31 (2026-12-13): top-bar region + shard (Telemetry debug fields,
  Game.log fallback); one-click `USER.cfg` write with backup and
  game-running guard.
- v0.1.30 (2026-12-13): high-G voice default-off; version badge CSS fix;
  window buttons fixed top-right.
- v0.1.29 (2026-12-13): bpm-synced ECG canvas; frameless window with
  in-app controls; closing the app closes the launcher console; high-G
  speaks G value, percent only for percent cues.
- v0.1.28 (2026-12-13): greeting race fixed (delay + renderer-ready gate).
- v0.1.27 (2026-12-13): engine-off fuel-zero treated as unknown, no voice;
  heading removed from Ship MFD.
- v0.1.26 (2026-12-13): braking warnings tightened to high-speed dives;
  overlay full-screen bounds; "4.10.3 not supported" badges; QT fuel N/A;
  no-data fields never warn.
- v0.1.25 (2026-12-13): gear-down suppresses braking/sink warnings; version
  single source; greeting once per cold start.
- v0.1.24 (2026-12-13): landing-profile braking thresholds; ship class_name
  normalization; two-column subsystems.
- v0.1.23 (2026-12-13): real-machine field mapping rewrite.
- v0.1.22 (2026-12-13): compliant connection wizard; `Start Wolf MFD.bat`.
- v0.1.21 (2026-12-12): autonomous Simulator QA; damage-rate and
  braking-margin display fixes.
- v0.1.20 (2026-12-12): subsystems merged into cockpit status panel.
- v0.1.19 (2026-12-12): no-bundle proto/script hard limit documented;
  `shields_restored` + `fuel_endurance_low` cues; mp3/wav/ogg resolution.
- v0.1.18 (2026-12-12): hourly earnings settlement; Game.log contract
  tagging with editable labels; logo "W"; PILOT panel removed.
- v0.1.17 (2026-12-12): estimate row + braking warnings + 198-ship dataset
  + self-update (phase 1 of the telemetry agreed spec).
- v0.1.16 (2026-12-12): personal information removed from greeting/docs.
- v0.1.15 (2026-12-12): renamed to Wolf MFD; connection greeting.
- v0.1.14 (2026-12-12): game-duplicated cues default-off (10 cues).
- v0.1.13 (2026-12-12): `VOICE_LIST.md` lines removed per user request.
- v0.1.12 (2026-12-12): compositional number fragments (58-file pack).
- v0.1.11 (2026-12-12): double-voice overlap fix (single-flight, dedupe).
- v0.1.10 (2026-12-12): voice fallback chain, audible without custom files.
- v0.1.9 (2026-12-12): custom-audio number concatenation; voice list.
- v0.1.8 (2026-12-12): 768x1336 layout; English voice selection.
- v0.1.7 (2026-12-12): overlay white bar fix.
- v0.1.6 (2026-12-12): one-screen Ship/Suit layout.
- v0.1.5-v0.1.3 (2026-12-12): narrow-window compression, QT/missile labels.
- v0.1.2 (2026-12-12): handoff file added, shipped with every release since.
- v0.1.1 (2026-12-12): heading tape centering; Windows install notes.
- v0.1.0 (2026-12-12): read-only MVP.
