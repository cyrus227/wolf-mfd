# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Star Citizen 5.0 players worldwide (both Traditional Chinese and English speakers) who run a secondary display—commonly a 768×1336 portrait sub-monitor or standard landscape display—alongside Borderless main-screen gameplay. Players glance at the dashboard mid-flight or in FPS combat to check critical ship/suit status, trigger permitted cockpit actions, track session aUEC earnings, and review blackbox events.

## Product Purpose
Wolf MFD is a 100% local, zero-telemetry desktop companion (Electron + React + Vite + pure CSS) for Star Citizen 5.0's official gRPC Telemetry SDK (`sc-5.0.0`). It turns raw flight, ship-system, suit-vital, and session data into an immediately scannable secondary-monitor MFD and a click-through main-screen alert/QT overlay, paired with offline voice warnings and a local WolfSCTool bridge.

Success means a pilot can read critical alerts and core telemetry in a split-second peripheral glance without visual clutter, and use secondary views (Controls, Recorder, Website, Settings) with the same clarity and polish as the primary flight screens.

## Positioning
Strictly local, offline-first, and compliant with CIG's unmodified official `sc-5.0.0` Telemetry gRPC proto—no memory injection, no process scraping, no automation macros, and zero external CDN or analytics dependencies—while offering player-initiated cockpit controls, customizable grid layouts, offline custom voice packs, and blackbox replay in one lightweight Windows app.

## Operating Context
- **Primary gameplay scene:** Dim or mixed-lighting desktop gaming setup; main monitor runs Star Citizen in Borderless mode with the transparent click-through overlay on top; secondary monitor (often 768×1336 portrait, or landscape/small resized window down to 480×540) displays Wolf MFD.
- **No-game preview:** Built-in 5-scenario Simulator inside Settings allows full UI inspection and testing without running Star Citizen.
- **Verification suite:** `npm run typecheck`, `npm test` (1,050+ Vitest unit and UI contract tests), and `npm run build`.

## Capabilities and Constraints
- **Core surfaces:** Frameless topbar + 7 views (`AUTO`, `Ship MFD`, `Suit HUD`, `Controls`, `Recorder` + `BlackBoxReplayPanel`, `Website`, `Settings`) plus the transparent click-through `Overlay`.
- **Technical invariants:**
  - Electron 35 + React 19 + TypeScript + Vite 6 + pure CSS (no Tailwind or CSS-in-JS).
  - 100% offline bundled fonts and assets—never load external CDN fonts or scripts.
  - `src/preload/index.ts` runs under `sandbox: true` and must only import `'electron'`.
  - No idle high-frequency `requestAnimationFrame` or `setInterval` when hidden or without data.
  - Never fabricate missing telemetry values (missing data displays `--` or `N/A`); never re-add intentionally removed items (artificial horizon, G-Force, Ship MFD Heading, `PULL UP` / `BRAKE NOW`).
  - Preserve legal/MIT/CIG SDK `sc-5.0.0` disclaimer in Settings and transparent click-through behavior on Overlay.
  - LF line endings; no personal account names, local absolute paths, or tokens in code or assets.
- **Flexible for redesign:** Layout rules from `UI_HANDOFF.md` and existing UI/CSS test assertions may be updated when a substantially clearer UX justifies it, while keeping core telemetry integrity, one-screen scannability on primary flight/suit views, and test suite passing.
- **Bilingual readiness:** Public release targets both Traditional Chinese and English players (full i18n coverage is an active goal).

## Brand Commitments
- **Name:** Wolf MFD.
- **Existing asset:** Circular Wolf emblem (`src/renderer/assets/wolf-icon.png`).
- **Visual theme:** Open to complete replacement; existing "Upgraded Dark Holo" styling in `design-system/MASTER.md` is treated as incumbent evidence, not a binding commitment.

## Evidence on Hand
- Repository codebase (`src/renderer/mfd/*`, `src/renderer/overlay/*`, `src/renderer/styles/wolf.css`, `src/shared/*`).
- `UI_HANDOFF.md` (architecture map, contract notes, and suggested improvement areas).
- `design-system/MASTER.md` (incumbent Dark Holo token and component spec).
- `src/renderer/assets/wolf-icon.png` and bundled `Chakra Petch` / `JetBrains Mono` `.woff2` fonts.
- Built-in 5-scenario Simulator (`src/shared/simulator.ts`) for live state preview.

## Product Principles
1. **Split-second peripheral legibility:** Critical alerts and primary telemetry must separate cleanly from ambient status so a pilot never hunts through chrome mid-combat.
2. **Signal over decoration:** Every border, tint, badge, and motion must encode real system state or user action—never sci-fi ornament for its own sake.
3. **Zero-lie telemetry:** Missing, unsupported, or disconnected states stay honest and calm (`--`, standby, ghosted), never fake zeros or loud false alarms.
4. **Uniform craft across all views:** Controls, Recorder, Website, and Settings must share the same disciplined hierarchy, spacing, and interaction quality as Ship MFD and Suit HUD.
5. **Bilingual public polish:** Labels, microcopy, and layouts must read cleanly and stay balanced for both Traditional Chinese and English players.
