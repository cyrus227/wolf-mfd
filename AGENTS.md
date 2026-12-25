# AGENTS.md — Wolf MFD

> Durable repo invariants and navigation pointers only (enforced `<= 150` lines by `tests/repoHygiene.test.ts`). Never log per-task history, current-state recaps, or changelogs here — `git log` owns history and gitignored `.collab/` owns active task state.

## Context Pointers

- **Design, themes & meters** → read `DESIGN.md` (single source of truth for the 4-theme system, tokens, SVG gauges, and adding themes).
- **Product scope & user context** → read `PRODUCT.md` (target displays, operating context, principles).
- **Review & platform standards** → read `CODING_STANDARDS.md` during planning/review (Windows AV hygiene, PowerShell isolation, CSS/panel test contracts, release dry-run discipline).
- **Voice pack spec** → `VOICE_LIST.md` (default-ON) and `VOICE_LIST_OPTIONAL.md` (optional), kept synced with `VOICE_LIST*.csv` via `tests/voiceListSync.test.ts`.
- **Setup & user guide** → `README.md`.

## Global Rules

- **Language**: Write `AGENTS.md`, `CODING_STANDARDS.md`, and `.collab/*` in English. App UI copy is Traditional Chinese (TW/HK); code, identifiers, CLI, and paths stay English.
- **Privacy & Local Data (P0)**: Never commit personal/account names, local absolute paths (use `<user>` in examples), tokens, API keys, or user/game data; keep local data gitignored.
- **Segment Ownership**: Edit only your own `AGENT:*` segment unless instructed otherwise. Do not modify `AGENTS.md` during feature/bugfix tasks unless explicitly listed in `allowed_files`.
- **Context Mismatch Failsafe**: If an active chat is working on a different repo than a pasted Kickoff Prompt or Handoff (ignore in a fresh chat), stop immediately without reading files or running commands, and warn the user.

## Hard Project Invariants

1. **Official SDK & Fair Play**: Bundle only the unmodified official `cig-oss/starcitizen-sdk` (`sc-5.0.0`) proto + `LICENSE` + `NOTICE.md` under `resources/proto/cig-sc-5.0.0/`. No game-memory/process injection, no scraping, no macros/automation; 5.0 native `TriggerGameAction` is player-initiated only (1 press = 1 action, dangerous actions require 2 s hold).
2. **Offline-First & Legal Voice**: Zero external CDN fonts or analytics. Use bundled fonts (`src/renderer/assets/fonts/`) and local custom audio or system TTS fallback — never unauthorized TTS endpoints or cloned third-party voices.
3. **Zero-Lie Telemetry**: Missing fields show `--` / `N/A` and never fire voice warnings. Never re-add intentionally removed items (artificial horizon, G-Force, Ship MFD Heading, `PULL UP` / `BRAKE NOW`).
4. **Target Layout & Packaging**: Ship MFD and Suit HUD fit one screen at **768×1336 portrait** without scrolling; Controls, Recorder, Website, and Settings scroll. Preserve local `node_modules`; keep `src/preload/index.ts` strictly `sandbox: true` (only `'electron'` runtime import).
5. **Line Endings & Version Sync**: Use LF line endings on all edited files. Keep `package.json`, `package-lock.json`, and `src/shared/version.ts` version numbers synchronized.

## Commands

```powershell
npm run typecheck   # renderer + main TypeScript checks
npm test            # Vitest suite (70+ files, 1,060+ tests)
npm run build       # dist/main + dist/renderer production build
npm run dev         # local Vite HMR (auto port 5173-5183) + Electron
```

---

## Segment: Muse Spark

- **Role**: Implement single-milestone specs on `muse/<task-slug>` branched from the locked `Base Commit SHA`, strictly within `allowed_files`, then report Handoff after `npm run typecheck`, `npm test`, and `npm run build` pass.
- **Keep This Segment Lean**: Do not append version history, `Current state`, or `Changelog` entries here (`tests/repoHygiene.test.ts` fails if `AGENTS.md` exceeds 150 lines or reintroduces those headings).
- **Blocked Protocol**: If repo access, spec requirements, or verification commands fail, stop and report `Status: BLOCKED` instead of guessing or weakening tests.

---

<!-- AGENT:ANTIGRAVITY:START -->
## Segment: Antigravity (Architect & Diff-Only Reviewer)

- **Role**: Plan compact single-milestone specs in gitignored `.collab/SPEC.md`, run Tier 0 → Tier 1 → Tier 2 diff reviews against `CODING_STANDARDS.md`, merge on user confirmation, and handle `.github/workflows/*`, dependency bumps, and binary assets directly.
- **Pre-Review Guardrails**: Never include `AGENTS.md` in `allowed_files` unless a task explicitly updates repo invariants. Enforce zero unauthorized lockfile/CI edits, zero test tampering, and zero PII/secret leaks.
- **Releases**: `.github/workflows/release.yml` builds the one-click Windows NSIS installer (`Wolf.MFD.Setup.<version>.exe`, `.blockmap`, `latest.yml`) plus source `.zip` / `manifest.json` / `SHA256SUMS.txt` on `v*` tag push. Run `workflow_dispatch` dry-run before tagging packaging/updater changes.
<!-- AGENT:ANTIGRAVITY:END -->
