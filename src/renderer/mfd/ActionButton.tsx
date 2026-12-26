import React, { useEffect, useRef, useState } from 'react';
import { formatActionLabel, isDangerousAction } from '../../shared/actionsCatalog';
import type { TelemetrySnapshot } from '../../shared/types';

// Stateful action button (TASK-010F): toggle LED / momentary flash /
// dangerous 2s press-and-hold confirm. Labels are friendly names only.

export const DANGEROUS_HOLD_MS = 2000;

export interface HoldConfirmController {
  start: () => void;
  cancel: () => void;
  dispose: () => void;
  readonly holding: boolean;
}

/**
 * Pure hold-confirm logic (unit-testable with injected timers):
 * releasing before holdMs confirms 0 times; reaching holdMs confirms
 * exactly once with elapsed >= holdMs.
 */
export function createHoldConfirm(opts: {
  holdMs?: number;
  onConfirm: (elapsedMs: number) => void;
  onProgress?: (ratio: number) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}): HoldConfirmController {
  const holdMs = opts.holdMs ?? DANGEROUS_HOLD_MS;
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer
    ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let progressTimer: unknown = null;
  let startedAt = 0;
  let holding = false;
  let disposed = false;

  const stopTimers = () => {
    if (timer !== null) clearTimer(timer);
    if (progressTimer !== null) clearTimer(progressTimer);
    timer = null;
    progressTimer = null;
  };
  const tickProgress = () => {
    if (!holding || disposed) return;
    const elapsed = now() - startedAt;
    opts.onProgress?.(Math.max(0, Math.min(1, elapsed / holdMs)));
    if (elapsed < holdMs) progressTimer = setTimer(tickProgress, 50);
  };

  return {
    get holding() { return holding; },
    start() {
      if (holding || disposed) return;
      holding = true;
      startedAt = now();
      opts.onProgress?.(0);
      timer = setTimer(() => {
        if (!holding || disposed) return;
        holding = false;
        stopTimers();
        opts.onProgress?.(1);
        opts.onConfirm(Math.max(holdMs, now() - startedAt));
      }, holdMs);
      progressTimer = setTimer(tickProgress, 50);
    },
    cancel() {
      if (!holding) return;
      holding = false;
      stopTimers();
      opts.onProgress?.(0);
    },
    dispose() {
      disposed = true;
      holding = false;
      stopTimers();
    },
  };
}

/** Telemetry toggle state for a control slot id; null = momentary/unknown. */
export function toggleStateForSlot(
  slotId: string, snap: TelemetrySnapshot, actionName?: string | null,
): boolean | null {
  const s = snap.ship;
  switch (slotId) {
    case 'gear': return s.gearDown;
    case 'vtol': return s.vtol;
    case 'lights': return s.lightsEnabled;
    case 'doors':
      // Resolved lock action shows lock state; open/close shows open.
      return actionName && /lock/i.test(actionName)
        ? s.doorsLocked : s.doorsOpen;
    case 'transform':
      return s.transformation === 'deployed' ? true
        : s.transformation === 'retracted' ? false : null;
    case 'staggered': return s.weapons.staggeredFire ?? null;
    case 'precision': return s.weapons.precisionLines ?? null;
    case 'pip': return s.weapons.useLagPips ?? null;
    case 'power':
      return s.annunciators.pwr === null ? null : s.annunciators.pwr !== 'off';
    case 'coupled': return s.ifcs.coupled;
    case 'gSafe': return s.ifcs.gSafe;
    case 'speedLimiter': return s.ifcs.speedLimiter;
    case 'nightVision': return s.ifcs.lightAmplification;
    case 'gimbalLock': return s.weapons.gimbalsLocked;
    case 'esp': return s.ifcs.esp;
    case 'proximityAssist': return s.ifcs.proximityAssist;
    default: return null;
  }
}

/** Telemetry toggle state inferred from an action name; null = momentary. */
export function toggleStateForAction(
  actionName: string, snap: TelemetrySnapshot,
): boolean | null {
  const n = actionName.toLowerCase();
  const s = snap.ship;
  // Specific patterns before generic ones (TASK-010M2A ordering):
  // proximity landing before proximity, doors lock before doors,
  // g-safe-by-boost before g-safe, advanced HUD before generic HUD.
  if (/proximity.*landing/.test(n)) return s.ifcs.proximityAssistLanding ?? null;
  if (/doors.*lock|lock.*doors/.test(n)) return s.doorsLocked;
  if (/advanced_hud.*scm/.test(n)) return s.ifcs.advancedHudScm ?? null;
  if (/advanced_hud.*nav/.test(n)) return s.ifcs.advancedHudNav ?? null;
  if (/hud_labels/.test(n)) return s.ifcs.advancedHudLabels ?? null;
  if (/g_?safe.*boost/.test(n)) return s.ifcs.gSafeDisabledByBoost ?? null;
  if (/spacebr(?:eak|ake).*boost/.test(n)) return s.ifcs.spacebrakeEnablesBoost ?? null;
  if (/staggered/.test(n)) return s.weapons.staggeredFire ?? null;
  if (/precision/.test(n)) return s.weapons.precisionLines ?? null;
  if (/lag_?pip/.test(n)) return s.weapons.useLagPips ?? null;
  if (/single_?pip/.test(n)) return s.weapons.useSinglePips ?? null;
  if (/fading_?pip/.test(n)) return s.weapons.useFadingPips ?? null;
  if (/convergence/.test(n)) return s.weapons.fallbackConvergenceDistance ?? null;
  if (/magnified/.test(n)) return s.weapons.magnifiedUi ?? null;
  if (/gravity_compensation/.test(n)) return s.ifcs.gravityCompensation ?? null;
  if (/stability/.test(n)) return s.ifcs.stability ?? null;
  if (/ifcs_core/.test(n)) return s.ifcs.core ?? null;
  if (/wind_compensation/.test(n)) return s.ifcs.windCompensation ?? null;
  if (/command_behaviou?r/.test(n)) return s.ifcs.commandBehaviour ?? null;
  if (/course_prediction/.test(n)) return s.ifcs.coursePrediction ?? null;
  if (/cruise/.test(n)) return s.ifcs.cruise;
  if (/transform|configuration|wing_fold/.test(n)) {
    return s.transformation === 'deployed' ? true
      : s.transformation === 'retracted' ? false : null;
  }
  if (/master_mode_set_scm/.test(n)) return s.masterMode === 'SCM';
  if (/master_mode_set_nav/.test(n)) return s.masterMode === 'NAVIGATION';
  if (/master_mode_set_stealth/.test(n)) return s.masterMode === 'STEALTH';
  const operatorSet = n.match(/operator_mode_set_(\w+)/);
  if (operatorSet) return snap.character.operatorMode === operatorSet[1];
  if (/landing_system|gear/.test(n)) return s.gearDown;
  if (/vtol/.test(n)) return s.vtol;
  if (/lights/.test(n)) return s.lightsEnabled;
  if (/doors/.test(n)) return s.doorsOpen;
  if (/gimbal.*lock|lock.*gimbal/.test(n)) return s.weapons.gimbalsLocked;
  if (/(^|_)esp($|_)/.test(n)) return s.ifcs.esp;
  if (/coupled/.test(n)) return s.ifcs.coupled;
  if (/g_?safe/.test(n)) return s.ifcs.gSafe;
  if (/speed_limiter|limiter/.test(n)) return s.ifcs.speedLimiter;
  if (/proximity/.test(n)) return s.ifcs.proximityAssist;
  if (/light_amplification|night_vision/.test(n)) return s.ifcs.lightAmplification;
  return null;
}

export interface ActionButtonProps {
  actionName: string;
  /** Short label override (GEAR / 燈光 / 1); default formatActionLabel. */
  label?: string;
  /** true/false = toggle LED; null/undefined = momentary flash. */
  isActive?: boolean | null;
  /** Middle/transitioning state: orange strip LED, never green/on. */
  transitioning?: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  onTrigger: (actionName: string, confirmedHoldMs?: number) => void;
  children?: React.ReactNode;
}

export function ActionButton({
  actionName, label, isActive, transitioning = false, disabled = false,
  className = '', title, onTrigger, children,
}: ActionButtonProps) {
  const dangerous = isDangerousAction(actionName);
  const [flash, setFlash] = useState(false);
  const [sent, setSent] = useState(false);
  const [holdRatio, setHoldRatio] = useState(0);
  const [liveMsg, setLiveMsg] = useState('');
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef(onTrigger);
  triggerRef.current = onTrigger;
  const nameRef = useRef(actionName);
  nameRef.current = actionName;

  const holdRef = useRef<HoldConfirmController | null>(null);
  if (holdRef.current === null) {
    holdRef.current = createHoldConfirm({
      holdMs: DANGEROUS_HOLD_MS,
      onProgress: (ratio) => setHoldRatio(ratio),
      onConfirm: (elapsedMs) => {
        triggerRef.current(nameRef.current, Math.max(DANGEROUS_HOLD_MS, elapsedMs));
        setHoldRatio(0);
        setSent(true);
        setLiveMsg('Sent');
        if (sentTimer.current) clearTimeout(sentTimer.current);
        sentTimer.current = setTimeout(() => {
          setSent(false);
          setLiveMsg('');
        }, 1200);
      },
    });
  }

  useEffect(() => () => {
    holdRef.current?.dispose();
    if (flashTimer.current) clearTimeout(flashTimer.current);
    if (sentTimer.current) clearTimeout(sentTimer.current);
  }, []);
  useEffect(() => {
    if (disabled) holdRef.current?.cancel();
  }, [disabled]);

  const startHold = () => {
    setSent(false);
    setLiveMsg('Holding 2 seconds to confirm');
    holdRef.current?.start();
  };
  const cancelHold = () => {
    if (holdRef.current?.holding) {
      setLiveMsg('Cancelled');
      holdRef.current.cancel();
    }
  };

  const startFlash = () => {
    if (isActive !== null && isActive !== undefined) return;
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 1000);
  };

  const holding = holdRatio > 0;
  return (
    <button
      type="button"
      className={`${className} action-btn${dangerous ? ' action-dangerous' : ''}`
        + `${flash ? ' action-flash' : ''}${holding ? ' action-holding' : ''}`
        + `${sent ? ' action-sent' : ''}`
        + `${isActive === true && !transitioning ? ' action-on' : ''}`}
      disabled={disabled}
      title={title}
      aria-pressed={isActive === null || isActive === undefined ? undefined : isActive}
      onClick={(e) => {
        if (dangerous) { e.preventDefault(); return; }
        if (disabled) return;
        startFlash();
        onTrigger(actionName);
      }}
      onPointerDown={(e) => {
        if (!dangerous || disabled || e.button !== 0) return;
        e.preventDefault();
        startHold();
      }}
      onPointerUp={() => { if (dangerous) cancelHold(); }}
      onPointerLeave={() => { if (dangerous) cancelHold(); }}
      onPointerCancel={() => { if (dangerous) cancelHold(); }}
      onBlur={() => { if (dangerous) cancelHold(); }}
      onKeyDown={(e) => {
        if (!dangerous || disabled) return;
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (!dangerous) return;
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          cancelHold();
        }
      }}
      onContextMenu={(e) => { if (dangerous) e.preventDefault(); }}
    >
      {dangerous && (
        <span className="action-hold-fill" aria-hidden="true"
          style={{ transform: `scaleX(${holdRatio})` }} />
      )}
      <span className="action-btn-main">
        <span className="action-btn-label">{label ?? formatActionLabel(actionName)}</span>
        {dangerous && (
          <span className="action-hold-hint">
            {sent ? 'SENT' : holding ? 'HOLD...' : 'HOLD 2s'}
          </span>
        )}
        {transitioning ? (
          <span className="action-led led-mid" aria-hidden="true" />
        ) : isActive !== null && isActive !== undefined && (
          <span className={`action-led${isActive ? ' led-on' : ''}`} aria-hidden="true" />
        )}
      </span>
      {dangerous && (
        <span className="sr-only" aria-live="polite">{liveMsg}</span>
      )}
      {children}
    </button>
  );
}
