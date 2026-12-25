# Product

## Platform

Windows desktop (Electron 35 + React 19 + TypeScript + Vite 6 + pure CSS — no Tailwind or CSS-in-JS).

## Users

Star Citizen 5.0 players running a secondary display—commonly a **768×1336 portrait** sub-monitor, standard landscape monitor, or compact window down to **480×540**—alongside Borderless main-screen gameplay. Players glance at the dashboard mid-flight or in FPS combat to check critical ship/suit status, trigger permitted cockpit actions, track session aUEC earnings, and review blackbox events.

## Product Purpose & Positioning

Wolf MFD is a 100% local, offline-first desktop companion for Star Citizen 5.0's official gRPC Telemetry SDK (`sc-5.0.0`). It turns live flight, ship-system, suit-vital, and session data into an immediately scannable secondary-monitor MFD and a transparent click-through main-screen alert/QT overlay, paired with offline voice warnings and a local WolfSCTool bridge.

Success means a pilot reads critical alerts and core telemetry in a split-second peripheral glance without visual clutter, while secondary views (`Controls`, `Recorder` + `BlackBoxReplayPanel`, `Website`, `Settings`) maintain the same clarity and polish as the primary flight screens.

## Operating Context

- **Primary setup:** Dim or mixed-lighting desktop gaming setup; main monitor runs Star Citizen in Borderless mode with the transparent click-through Overlay on top; secondary monitor runs Wolf MFD (`AUTO`, `Ship MFD`, `Suit HUD`, `Controls`, `Recorder`, `Website`, `Settings`).
- **No-game preview:** Built-in 5-scenario Simulator (`src/shared/simulator.ts`) inside Settings enables full UI development and testing without running Star Citizen.
- **Language scope:** Current app UI uses Traditional Chinese (TW/HK) with concise English avionics labels; full multi-language i18n is a future goal (do not introduce an i18n framework unless a task explicitly scopes it).
- **Engineering invariants:** See `AGENTS.md` (single source of truth for SDK compliance, offline-first, zero-lie telemetry, sandbox preload, and layout rules).

## Brand & Visual System

- **Name:** Wolf MFD · **Emblem:** `src/renderer/assets/wolf-icon.png` · **Fonts:** bundled `Chakra Petch` & `JetBrains Mono` (`src/renderer/assets/fonts/`).
- **Themes:** 4-theme precision instrument system (`instrument`, `pitwall`, `tactical`, `daylight`) specified in `DESIGN.md` and registered in `src/shared/themes.ts`.

## Product Principles

1. **Split-second peripheral legibility:** Critical alerts and primary telemetry separate cleanly from ambient status so a pilot never hunts through chrome mid-combat.
2. **Signal over decoration:** Every border, tint, badge, and motion encodes real system state or user action—never sci-fi ornament for its own sake.
3. **Zero-lie telemetry:** Missing, unsupported, or disconnected states stay honest and calm (`--`, standby, ghosted), never fake zeros or false alarms.
4. **Uniform craft across all views:** Controls, Recorder, Website, and Settings share the same disciplined hierarchy, spacing, and interaction quality as Ship MFD and Suit HUD.

## Explicitly Rejected (Do Not Re-Propose)

- Local web server / phone-tablet browser companion (`本機網頁版`).
- Location verb prefixes (`Landed at ...` / `Flying at ...`).
- Topbar Master Warning replacing location (main-screen Overlay handles alerts).
- Follow-the-Ship manufacturer themes.
- 3-minute Trends chart on main UI (trend data belongs in debug/bug reports only).
- Custom `.proto` path setting (replaced by bundled official `sc-5.0.0` proto).
- Radar Ping (`v_invoke_ping`) button.
- Voice cues: `server_degraded`, `master_mode_spooled`, `doors_unlocked`.
- Removed flight/HUD items: artificial horizon, G-Force, Ship MFD Heading, `PULL UP` / `BRAKE NOW`.
