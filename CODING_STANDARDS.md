# Wolf MFD — Coding & Review Standards

Read during **design, planning, and code review** (not preloaded during routine implementation). Mechanical checks (TypeScript, Vitest, preload sandbox require-check, `AGENTS.md` line cap) live in `tests/repoHygiene.test.ts` and `.github/workflows/ci.yml`; this file holds judgement standards that automated linters cannot enforce.

---

## 1. Windows Packaging, Security & Antivirus Hygiene

- **Standard Installers Over Custom Swap Scripts**: Packaged Windows builds distribute as a one-click per-user NSIS installer (`electron-builder --win nsis`) updated via `electron-updater`. Never spawn `-WindowStyle Hidden powershell.exe` to download, rename, or replace `.exe` binaries from `%TEMP%` or `%APPDATA%` — behavioral AV engines (e.g., Kaspersky `PDM:Trojan.Win32.Generic`) flag unsigned self-swapping executables as droppers.
- **Idle Auto-Update Gate**: Keep `autoUpdater.autoDownload = false` and `autoUpdater.autoInstallOnAppQuit = false`. Every automatic update path must pass the fail-safe `isGameRunning()` guard (errors or running game keep state `'available'` with zero downloads).
- **PowerShell 5.1 vs PowerShell 7 Isolation**: When spawning Windows PowerShell (`powershell.exe`) from Node/Electron (including on GitHub Actions `windows-latest`, which runs `pwsh`), strip `PSModulePath` from the child env and pass all file paths via environment variables — never interpolate paths into `-Command` strings. Use `.NET` APIs (`[System.IO.Compression.ZipFile]`) over PowerShell modules where possible.
- **External Text Sanitization**: Strip HTML tags and decode entities from any third-party API text (e.g., GitHub Releases `releaseNotes`) before rendering in MFD UI. Redact local paths and tokens from all logs, error messages, and debug exports.

## 2. Electron Process & Performance Boundaries

- **Sandboxed Preload (`sandbox: true`)**: `src/preload/index.ts` runs with `contextIsolation: true, nodeIntegration: false, sandbox: true`. Never disable sandbox to work around an import error; keep preload limited to `'electron'` runtime imports and `import type`.
- **Idle Resource Discipline**: Gate background child processes (e.g., `ForegroundWindowMonitor`) to active live gRPC sessions only. Pause `requestAnimationFrame` loops and timers when data is absent or `document.hidden` is true. Keep 5 Hz IPC broadcasts delta-encoded for MFD and suppressed when Overlay is hidden.

## 3. UI, CSS & Test Contracts

Consult `DESIGN.md` for theme tokens and meter geometry, and verify these cross-file invariants on every UI review:

- **Settings Panel Count**: `SettingsView` maintains exactly **7 collapsible `.panel` sections** (`debug`, `theme`, `voice`, `thresholds`, `shipData`, `window`, `connection`) plus `<footer className="settings-disclaimer">`. Mini MFD theme previews use `.theme-preview-card`, never `.panel`.
- **CSS Media-Block Ordering (`src/renderer/styles/wolf.css`)**:
  - Keep `.label-combobox-menu` and `.ledger-table` strictly **before** the final `@media (max-width: 639px)` block (`tests/task010s4b.test.ts`).
  - Preserve the legacy `@media (max-width: 560px)` rules tested by `tests/task010s4.test.ts`; place theme-layer narrow overrides inside `.mfd-root[data-theme]`.
- **Nested Theme Isolation**: When adding a theme or modifying `.bar` / `.circle-dial` / `.bb-btn` styles, update the `(0,3,0)` `.mfd-root .theme-preview-stage[data-theme="..."]` rules in `wolf.css` so outer themes do not bleed into the Settings preview.
- **Healthy Shield Color Binding**: Healthy shield readouts bind to `var(--cyan)` (nominal meter color per theme); connection/OK status uses `var(--ok)`.
- **Zero-Lie Telemetry**: Missing fields render `--` or `N/A` and never trigger alerts. Do not re-add removed items (artificial horizon, G-Force, Ship MFD Heading, `PULL UP` / `BRAKE NOW`).

## 4. Release & Verification Discipline

- **Dry-Run Packaging Changes**: Before tagging a public `v*` release after changes to packaging, `electron-updater`, `preload`, or `.github/workflows/release.yml`, run a `workflow_dispatch` dry-run and smoke-test the produced artifact on Windows.
- **Version Sync**: Keep `package.json`, `package-lock.json`, and `src/shared/version.ts` identical on every bump (enforced by `tests/version.test.ts`).
- **Voice Modularity Gate**: Before generating local custom audio clips (never committed), verify `alertEngine.ts`, `wolfVoiceEngine.ts`, and `VOICE_LIST*.{md,csv}` compose alerts from reusable modular word/number clips rather than monolithic phrases.
