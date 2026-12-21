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
  slotId: string, snap: TelemetrySnapshot,
): boolean | null {
  const s = snap.ship;
  switch (slotId) {
    case 'gear': return s.gearDown;
    case 'vtol': return s.vtol;
    case 'lights': return s.lightsEnabled;
    case 'doors': return s.doorsOpen;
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
  /** Short label override (GEAR / 燈光 / T1); default formatActionLabel. */
  label?: string;
  /** Secondary line (state text / category / friendly name). */
  sublabel?: string;
  /** true/false = toggle LED; null/undefined = momentary flash. */
  isActive?: boolean | null;
  disabled?: boolean;
  className?: string;
  title?: string;
  onTrigger: (actionName: string, confirmedHoldMs?: number) => void;
  children?: React.ReactNode;
}

export function ActionButton({
  actionName, label, sublabel, isActive, disabled = false,
  className = '', title, onTrigger, children,
}: ActionButtonProps) {
  const dangerous = isDangerousAction(actionName);
  const [flash, setFlash] = useState(false);
  const [holdRatio, setHoldRatio] = useState(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      },
    });
  }

  useEffect(() => () => {
    holdRef.current?.dispose();
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);
  useEffect(() => {
    if (disabled) holdRef.current?.cancel();
  }, [disabled]);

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
        + `${isActive === true ? ' action-on' : ''}`}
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
        holdRef.current?.start();
      }}
      onPointerUp={() => { if (dangerous) holdRef.current?.cancel(); }}
      onPointerLeave={() => { if (dangerous) holdRef.current?.cancel(); }}
      onPointerCancel={() => { if (dangerous) holdRef.current?.cancel(); }}
      onBlur={() => { if (dangerous) holdRef.current?.cancel(); }}
      onKeyDown={(e) => {
        if (!dangerous || disabled) return;
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          holdRef.current?.start();
        }
      }}
      onKeyUp={(e) => {
        if (!dangerous) return;
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          holdRef.current?.cancel();
        }
      }}
      onContextMenu={(e) => { if (dangerous) e.preventDefault(); }}
    >
      {dangerous && (
        <span className="action-hold-fill" aria-hidden="true"
          style={{ transform: `scaleX(${holdRatio})` }} />
      )}
      <span className="action-btn-main">
        {isActive !== null && isActive !== undefined && (
          <span className={`action-led${isActive ? ' led-on' : ''}`} aria-hidden="true" />
        )}
        <span className="action-btn-label">{label ?? formatActionLabel(actionName)}</span>
        {dangerous && <span className="action-hold-hint">HOLD 2s</span>}
      </span>
      {sublabel && <span className="action-btn-sub">{sublabel}</span>}
      {children}
    </button>
  );
}
