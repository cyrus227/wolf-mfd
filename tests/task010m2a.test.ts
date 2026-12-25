import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import { GRID_LAYOUT_SPECS } from '../src/shared/gridLayout';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  AppState, TriggerableActionInfo, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import {
  ActionButton, toggleStateForAction, toggleStateForSlot,
} from '../src/renderer/mfd/ActionButton';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import {
  QtHalfArcs, ShipMfdView, operatorModeFullLabel,
} from '../src/renderer/mfd/ShipMfdView';
import {
  Bar, CircleDial, EnvArcGauge, ThermometerGauge,
} from '../src/renderer/mfd/components';

// TASK-010M2A: cockpit LEDs/meters, full SC 5.0 state mapping,
// orange middle-state LEDs, white meter tip bars (shield excluded).

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const act = (actionName: string): TriggerableActionInfo => ({
  actionName, category: 'vehicle', holdable: false,
});

function makeState(
  mutate?: (state: AppState) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  const state = {
    settings: defaultSettings(),
    snapshot,
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('TASK-010M2A telemetry mapping', () => {
  it('maps vtolState, weapons.settings, flight.settings, turret light', () => {
    const snap = mapGrpcMessage({
      vehicle: {
        state: {
          flight: {
            state: { gear: 'DEPLOYED', vtol: 'DEPLOYING', is_landed: false },
            settings: {
              ifcs_gravity_compensation: { available: true, active: true },
              ifcs_proximity_assist_landing: { available: true, active: false },
              ifcs_stability: { available: false, active: true },
              ifcs_core: { available: true, active: true },
              ifcs_wind_compensation: { available: true, active: false },
              ifcs_command_behaviour: { available: true, active: true },
              ifcs_spacebreak_enables_boost: true,
              ifcs_g_safe_disabled_by_boost: false,
              advanced_hud_enabled_scm: true,
              advanced_hud_enabled_nav: false,
              advanced_hud_labels: true,
              course_prediction: false,
            },
          },
          weapons: {
            weapons: [{ ready_to_fire: true }],
            settings: {
              staggered_fire: true,
              precision_lines: false,
              use_lag_pips: true,
              use_single_pips: false,
              use_fading_pips: true,
              fallback_convergence_distance: false,
              magnified_ui: true,
            },
          },
        },
      },
      turret: { light_amplification: true },
    }, 1000, 19);
    expect(snap.ship.vtolState).toBe('deploying');
    expect(snap.ship.vtol).toBe(true);
    expect(snap.ship.weapons).toMatchObject({
      staggeredFire: true, precisionLines: false, useLagPips: true,
      useSinglePips: false, useFadingPips: true,
      fallbackConvergenceDistance: false, magnifiedUi: true,
    });
    expect(snap.ship.ifcs.stability ?? null).toBeNull();
    expect(snap.ship.ifcs).toMatchObject({
      gravityCompensation: true, proximityAssistLanding: false,
      core: true, windCompensation: false,
      commandBehaviour: true, spacebrakeEnablesBoost: true,
      gSafeDisabledByBoost: false, advancedHudScm: true,
      advancedHudNav: false, advancedHudLabels: true,
      coursePrediction: false,
    });
    expect(snap.ship.ifcs.lightAmplification).toBe(true);
  });

  it('turret light merges with flight light; absent fields stay null', () => {
    const flightLight = (on: boolean, turret?: boolean) => mapGrpcMessage({
      vehicle: {
        state: {
          flight: { settings: { light_amplification: on } },
        },
      },
      ...(turret === undefined
        ? {} : { turret: { light_amplification: turret } }),
    }, 0, 0).ship.ifcs.lightAmplification;
    expect(flightLight(false, true)).toBe(true);
    expect(flightLight(true, false)).toBe(true);
    expect(flightLight(false, false)).toBe(false);
    expect(flightLight(false)).toBe(false);

    const empty = mapGrpcMessage({}, 0, 0);
    expect(empty.ship.vtolState).toBeNull();
    // Optional mapped fields are absent when unknown (consumers
    // null-coalesce); emptySnapshot defaults them to null.
    expect(empty.ship.weapons.staggeredFire ?? null).toBeNull();
    expect(empty.ship.ifcs.gravityCompensation ?? null).toBeNull();
    expect(empty.ship.ifcs.coursePrediction ?? null).toBeNull();
    expect(emptySnapshot(0).ship.weapons.staggeredFire).toBeNull();
    expect(emptySnapshot(0).ship.ifcs.gravityCompensation).toBeNull();
  });
});

describe('TASK-010M2A LED wiring', () => {
  const snap = () => {
    const s = emptySnapshot(0);
    s.ship.weapons.staggeredFire = true;
    s.ship.weapons.precisionLines = false;
    s.ship.weapons.useLagPips = true;
    s.ship.weapons.useSinglePips = false;
    s.ship.weapons.useFadingPips = true;
    s.ship.weapons.fallbackConvergenceDistance = false;
    s.ship.weapons.magnifiedUi = true;
    s.ship.ifcs.proximityAssist = true;
    s.ship.ifcs.proximityAssistLanding = false;
    s.ship.ifcs.cruise = true;
    s.ship.ifcs.gravityCompensation = false;
    s.ship.ifcs.stability = true;
    s.ship.ifcs.core = false;
    s.ship.ifcs.windCompensation = true;
    s.ship.ifcs.commandBehaviour = false;
    s.ship.ifcs.spacebrakeEnablesBoost = true;
    s.ship.ifcs.gSafeDisabledByBoost = false;
    s.ship.ifcs.gSafe = true;
    s.ship.ifcs.advancedHudScm = true;
    s.ship.ifcs.advancedHudNav = false;
    s.ship.ifcs.advancedHudLabels = true;
    s.ship.ifcs.coursePrediction = false;
    s.ship.doorsOpen = true;
    s.ship.doorsLocked = false;
    s.ship.transformation = 'deployed';
    s.ship.masterMode = 'SCM';
    s.character.operatorMode = 'turret';
    return s;
  };

  it('toggleStateForSlot: staggered/precision/pip/transform/doors', () => {
    const s = snap();
    expect(toggleStateForSlot('staggered', s)).toBe(true);
    expect(toggleStateForSlot('precision', s)).toBe(false);
    expect(toggleStateForSlot('pip', s)).toBe(true);
    expect(toggleStateForSlot('transform', s)).toBe(true);
    s.ship.transformation = 'retracted';
    expect(toggleStateForSlot('transform', s)).toBe(false);
    s.ship.transformation = 'deploying';
    expect(toggleStateForSlot('transform', s)).toBeNull();
    expect(toggleStateForSlot('doors', s, 'v_doors_lock_toggle_all'))
      .toBe(false);
    expect(toggleStateForSlot('doors', s, 'v_doors_toggle_all')).toBe(true);
    expect(toggleStateForSlot('doors', s)).toBe(true);
  });

  it('toggleStateForAction: specific patterns before generic', () => {
    const s = snap();
    const cases: [string, boolean][] = [
      ['v_ifcs_toggle_proximity_assist_landing', false],
      ['v_ifcs_toggle_proximity_assist', true],
      ['v_doors_lock_toggle_all', false],
      ['v_doors_toggle_all', true],
      ['v_weapon_staggered_fire_toggle', true],
      ['v_weapon_precision_lines_toggle', false],
      ['v_weapon_use_lag_pips_toggle', true],
      ['v_weapon_use_single_pips_toggle', false],
      ['v_weapon_use_fading_pips_toggle', true],
      ['v_weapon_fallback_convergence_distance_toggle', false],
      ['v_weapon_magnified_ui_toggle', true],
      ['v_ifcs_toggle_cruise_mode', true],
      ['v_ifcs_gravity_compensation_toggle', false],
      ['v_ifcs_stability_toggle', true],
      ['v_ifcs_core_toggle', false],
      ['v_ifcs_wind_compensation_toggle', true],
      ['v_ifcs_command_behaviour_toggle', false],
      ['v_ifcs_command_behavior_toggle', false],
      ['v_ifcs_spacebreak_enables_boost_toggle', true],
      ['v_ifcs_spacebrake_enables_boost_toggle', true],
      ['v_ifcs_g_safe_disabled_by_boost_toggle', false],
      ['v_ifcs_toggle_g_safe', true],
      ['v_advanced_hud_enabled_scm_toggle', true],
      ['v_advanced_hud_enabled_nav_toggle', false],
      ['v_advanced_hud_labels_toggle', true],
      ['v_course_prediction_toggle', false],
      ['v_toggle_configuration', true],
      ['v_master_mode_set_scm', true],
      ['v_master_mode_set_nav', false],
      ['v_master_mode_set_stealth', false],
      ['v_operator_mode_set_turret', true],
      ['v_operator_mode_set_combat', false],
      ['v_operator_mode_set_quantum_navigation', false],
    ];
    for (const [name, expected] of cases) {
      expect(toggleStateForAction(name, s), name).toBe(expected);
    }
    s.ship.masterMode = 'NAVIGATION';
    expect(toggleStateForAction('v_master_mode_set_nav', s)).toBe(true);
    s.ship.masterMode = 'STEALTH';
    expect(toggleStateForAction('v_master_mode_set_stealth', s)).toBe(true);
  });

  it('ControlsView wires staggered/precision/pip LEDs', () => {
    const html = render(React.createElement(ControlsView, {
      state: makeState((st) => {
        st.snapshot.ship.weapons.staggeredFire = true;
        st.snapshot.ship.weapons.precisionLines = false;
        st.snapshot.ship.weapons.useLagPips = true;
      }, [
        act('v_weapon_staggered_fire_toggle'),
        act('v_weapon_precision_lines_toggle'),
        act('v_weapon_pip_toggle'),
      ]),
    }));
    expect(html).toContain('Staggered Fire');
    expect(html).toContain('Precision Lines');
    expect(html).toContain('Lag/Lead PIP');
    expect(count(html, 'action-led led-on')).toBe(2);
  });
});

describe('TASK-010M2A orange middle-state LEDs', () => {
  it('ActionButton transitioning renders led-mid, never led-on/action-on', () => {
    const on = render(React.createElement(ActionButton, {
      actionName: 'v_toggle_landing_system', label: 'GEAR',
      isActive: true, transitioning: true, onTrigger: () => undefined,
    }));
    expect(on).toContain('action-led led-mid');
    expect(on).not.toContain('led-on');
    expect(on).not.toContain('action-on');
    const unknown = render(React.createElement(ActionButton, {
      actionName: 'v_toggle_configuration', label: 'XFORM',
      isActive: null, transitioning: true, onTrigger: () => undefined,
    }));
    expect(unknown).toContain('action-led led-mid');
  });

  it('ShipMfdView: gear/vtol/transform/master/qt middle states', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((st) => {
        const s = st.snapshot.ship;
        s.gearState = 'deploying';
        s.gearDown = true;
        s.vtolState = 'retracting';
        s.vtol = false;
        s.transformation = 'deploying';
        s.masterMode = 'SCM';
        s.masterModeSpooled = false;
        s.quantumTravel = simQuantumTravel('aligning');
      }),
    }));
    expect(count(html, 'action-led led-mid')).toBe(5);

    const cooldown = render(React.createElement(ShipMfdView, {
      state: makeState((st) => {
        st.snapshot.ship.quantumTravel = simQuantumTravel('cooldown');
      }),
    }));
    expect(count(cooldown, 'action-led led-mid')).toBe(1);

    const traveling = render(React.createElement(ShipMfdView, {
      state: makeState((st) => {
        st.snapshot.ship.quantumTravel = simQuantumTravel('traveling');
      }),
    }));
    expect(count(traveling, 'action-led led-mid')).toBe(0);
    expect(traveling).toContain('action-led led-on');
  });
});

describe('TASK-010M2A cockpit panel', () => {
  it('operatorModeFullLabel table', () => {
    expect(operatorModeFullLabel('combat')).toBe('Combat');
    expect(operatorModeFullLabel('missile')).toBe('Missile');
    expect(operatorModeFullLabel('scanning')).toBe('Scanning');
    expect(operatorModeFullLabel('mining')).toBe('Mining');
    expect(operatorModeFullLabel('salvage')).toBe('Salvage');
    expect(operatorModeFullLabel('quantum_navigation')).toBe('Quantum');
    expect(operatorModeFullLabel('turret')).toBe('Turret');
    expect(operatorModeFullLabel('flight')).toBe('Flight');
    expect(operatorModeFullLabel('refuel')).toBe('Refuel');
    expect(operatorModeFullLabel('inactive')).toBe('Mode');
    expect(operatorModeFullLabel(null)).toBe('Mode');
    expect(operatorModeFullLabel(undefined)).toBe('Mode');
  });

  it('Cockpit heading, 16 deck tiles XFORM/SPED, MODE outside grid', () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const spec = GRID_LAYOUT_SPECS[orientation].shipDeck;
      expect(spec.defaults).toHaveLength(16);
      const transform = spec.defaults.find((d) => d.id === 'sys-transform');
      expect(transform).toMatchObject({ x: 0, y: 3, w: 2, h: 2, minW: 1, minH: 1 });
      expect(spec.defaults.map((d) => d.id)).not.toContain('sys-mode');
    }
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((st) => {
        st.snapshot.character.operatorMode = 'turret';
      }),
    }));
    expect(html).toContain('Cockpit');
    expect(html).not.toContain('座艙狀態');
    expect(count(html, 'class="bb-btn')).toBe(16);
    expect(html).toContain('>XFORM<');
    expect(html).toContain('>SPED<');
    expect(html).not.toContain('>LIM<');
    // TASK-010S1 swap: header Master Mode button sits before
    // (outside) the deck GridCanvas; deck tile is short Operator.
    expect(html.indexOf('cockpit-header'))
      .toBeLessThan(html.indexOf('power-core-deck'));
    expect(html.indexOf('cockpit-mode-btn'))
      .toBeLessThan(html.indexOf('power-core-deck'));
    expect(html).toContain('>M.TUR<');
    expect(html).not.toContain('>Turret<');
  });
});

describe('TASK-010M2A white meter tip bars (shield excluded)', () => {
  it('CircleDial / EnvArcGauge / ThermometerGauge / Bar tips', () => {
    expect(render(React.createElement(CircleDial, { label: 'H2', value: 50 })))
      .toContain('meter-tip');
    expect(render(React.createElement(CircleDial, {
      label: 'SHLD', value: 50, hideTip: true,
    }))).not.toContain('meter-tip');
    expect(render(React.createElement(CircleDial, { label: 'H2', value: 0 })))
      .not.toContain('meter-tip');
    expect(render(React.createElement(CircleDial, { label: 'H2', value: null })))
      .not.toContain('meter-tip');
    expect(render(React.createElement(EnvArcGauge, {
      label: 'O2', value: 50, unit: '%', min: 0, max: 100,
    }))).toContain('meter-tip');
    expect(render(React.createElement(EnvArcGauge, {
      label: 'O2', value: 0, unit: '%', min: 0, max: 100,
    }))).not.toContain('meter-tip');
    expect(render(React.createElement(ThermometerGauge, {
      label: 'TEMP', value: 20, min: -10, max: 50,
    }))).toContain('meter-tip');
    expect(render(React.createElement(Bar, { value: 50 }))).toContain('bar-tip');
    expect(render(React.createElement(Bar, { value: 50, hideTip: true })))
      .not.toContain('bar-tip');
    expect(render(React.createElement(Bar, { value: 0 })))
      .not.toContain('bar-tip');
  });

  it('QtHalfArcs CAL/SPL tips only when ratio > 0', () => {
    const both = render(React.createElement(QtHalfArcs, {
      calibrationPercent: 50, spoolPercent: 80,
    }));
    expect(count(both, 'class="meter-tip"')).toBe(2); // TASK-010N border underlay excluded
    const calOnly = render(React.createElement(QtHalfArcs, {
      calibrationPercent: 50, spoolPercent: 0,
    }));
    expect(count(calOnly, 'class="meter-tip"')).toBe(1);
    const none = render(React.createElement(QtHalfArcs, {
      calibrationPercent: null, spoolPercent: 0,
    }));
    expect(count(none, 'meter-tip')).toBe(0);
  });

  it('ShipMfdView: HULL tip present, shield meters have no tips', () => {
    const shieldOnly = (shields: number[]) => render(
      React.createElement(ShipMfdView, {
        state: makeState((st) => {
          const s = st.snapshot.ship;
          s.masterMode = 'SCM';
          s.shields = shields;
          s.shieldLevelPercent = 80;
          s.hullPercent = 90;
          s.h2FuelPercent = null;
          s.qtFuelPercent = null;
          s.boostPercent = null;
        }),
      }),
    );
    for (const shields of [[80], [80, 70, 60], [80, 70, 60, 50]]) {
      const html = shieldOnly(shields);
      expect(html).toContain('hull-vbar-tip');
      expect(html).not.toContain('meter-tip');
      expect(html).not.toContain('class="bar-tip"');
    }
    const hullZero = render(React.createElement(ShipMfdView, {
      state: makeState((st) => { st.snapshot.ship.hullPercent = 0; }),
    }));
    expect(hullZero).not.toContain('hull-vbar-tip');
  });
});

describe('TASK-010M2A CSS block', () => {
  it('borderless QT slot, HULL parity, led-mid, controls centering', () => {
    const raw = readFileSync(
      new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
    );
    // Windows CRLF checkout hygiene: no mixed line endings.
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
    const css = raw.replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010M2A'));
    expect(block).toContain('.shield-qt-slot.qt-slot');
    expect(block).toContain('border: none;');
    expect(block).toContain('background: transparent;');
    expect(block).toContain('padding: 0;');
    expect(block).toContain('.shield-hull-row.is-qt .hull-vbar');
    expect(block).toContain('height: min(100cqh, calc(100cqw - 54px));');
    expect(block).toContain('.action-led.led-mid');
    expect(block).toContain('background: var(--warn);');
    expect(block).toContain('box-shadow: 0 0 6px var(--warn);');
    expect(block).toContain('.control-btn');
    expect(block).toContain('align-items: center;');
    expect(block).toContain('justify-content: center;');
    expect(block).toContain('text-align: center;');
    expect(block).toContain('.control-btn .action-btn-main');
    expect(block).toContain('prefers-reduced-motion: reduce');
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    // Earlier test-checked selectors survive.
    expect(css).toContain('.qt-slot { container-type: size; }');
    expect(css).toContain('.ship-fit .shield-qt-slot { height: 100%;');
  });
});
