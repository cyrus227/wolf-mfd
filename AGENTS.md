# AGENTS.md — Wolf MFD

> Durable repo invariants and context pointers only (`<= 150` lines enforced by `tests/repoHygiene.test.ts`). History lives in `git log`; active task state lives in gitignored `.collab/`.

## Context Pointers

- **UI / themes / gauges** → read `DESIGN.md` (4-theme architecture, tokens, SVG meters, adding themes).
- **Product scope / rejected ideas** → read `PRODUCT.md` (target displays, operating context, principles, do-not-repropose list).
- **Planning / code review / releases** → read `CODING_STANDARDS.md` (Windows AV hygiene, PowerShell isolation, CSS/panel review checks, release dry-run discipline).
- **Voice pack files** → `VOICE_LIST.md` (default-ON) and `VOICE_LIST_OPTIONAL.md` (optional), synced with `VOICE_LIST*.csv` by `tests/voiceListSync.test.ts`.
- **Setup & user guide** → `README.md`.

## Global Rules

- **Language**: Write repo docs (`AGENTS.md`, `CODING_STANDARDS.md`, `.collab/*`) in English; code, identifiers, CLI, and paths in English. App UI copy is Traditional Chinese (TW/HK) with concise English avionics labels (full multi-language i18n is future scope — do not introduce an i18n framework unasked).
- **Privacy & Local Data (P0)**: Never commit personal/account names, local absolute paths (use `<user>` in examples), tokens, API keys, or user/game data; keep local data gitignored.
- **Ownership & Failsafe**: Edit only your own `AGENT:*` segment unless instructed otherwise, and leave `AGENTS.md` untouched during feature/bugfix tasks unless listed in `allowed_files`. If an active chat is on a different repo than a pasted Kickoff/Handoff (ignore in a fresh chat), stop immediately and warn the user.

## Hard Project Invariants

1. **Official SDK & Fair Play**: Bundle only unmodified `cig-oss/starcitizen-sdk` (`sc-5.0.0`) proto + `LICENSE` + `NOTICE.md` under `resources/proto/cig-sc-5.0.0/`. No memory/process injection, scraping, or macros; `TriggerGameAction` is player-initiated only (1 press = 1 action; dangerous actions require 2 s hold).
2. **Offline-First & Legal Voice**: Zero external CDN fonts or analytics. Use bundled fonts (`src/renderer/assets/fonts/`) and local custom audio or system TTS fallback — never unauthorized TTS endpoints or cloned third-party voices.
3. **Zero-Lie Telemetry**: Missing fields display `--` / `N/A` and never trigger alerts. Never re-add intentionally removed items (artificial horizon, G-Force, Ship MFD Heading, `PULL UP` / `BRAKE NOW`).
4. **Target Layout & Packaging**: Ship MFD and Suit HUD fit one screen at **768×1336 portrait** without scrolling; Controls, Recorder, Website, and Settings scroll. Preserve local `node_modules`; keep `src/preload/index.ts` under `sandbox: true` with only `'electron'` runtime import.
5. **Hygiene & Version Sync**: Use LF line endings on all edited files. Keep `package.json`, `package-lock.json`, and `src/shared/version.ts` synchronized.

---

<!-- AGENT:MUSE:START -->
## Segment: Muse Spark

- Implement single-milestone specs on `muse/<task-slug>` branched from `Base Commit SHA`, strictly within `allowed_files`, and report Handoff after `npm run typecheck`, `npm test`, and `npm run build` pass.
- If repo access, spec requirements, or verification commands fail, stop and report `Status: BLOCKED` instead of guessing or weakening tests.
<!-- AGENT:MUSE:END -->

---

<!-- AGENT:ANTIGRAVITY:START -->
## Segment: Antigravity (Architect & Diff-Only Reviewer)

- Plan compact single-milestone specs in `.collab/SPEC.md`, review diffs against `CODING_STANDARDS.md`, merge on user confirmation, and handle `.github/workflows/*`, dependency bumps, and binary assets directly.
- Releases run via `.github/workflows/release.yml` on `v*` tag push (one-click Windows NSIS installer + `.blockmap` + `latest.yml` + source `.zip` / `manifest.json` / `SHA256SUMS.txt`). Run `workflow_dispatch` dry-run before tagging packaging/updater changes.
<!-- AGENT:ANTIGRAVITY:END -->
