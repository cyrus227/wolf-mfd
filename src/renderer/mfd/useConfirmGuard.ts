import { useEffect, useRef, useState } from 'react';

export const CONFIRM_ARM_DELAY_MS = 800;

export interface ConfirmGuardOptions {
  /** Minimum wait (ms) after first click before second click confirms. */
  armMs?: number;
  /** Auto-cancel timeout (ms) after first click. */
  timeoutMs?: number;
  /** Data attribute selector kept open when clicking inside. */
  attrName?: string;
}

export interface ConfirmGuard<K extends string> {
  pendingKey: K | null;
  armed: boolean;
  isPending: (key: K) => boolean;
  isArming: (key: K) => boolean;
  isArmed: (key: K) => boolean;
  /**
   * Handle a click on the guarded button:
   * - First click arms the key (after armMs).
   * - Click during armMs is ignored (accidental double-click protection).
   * - Click after armMs runs onConfirm() and resets.
   */
  handleClick: (key: K, onConfirm: () => void) => void;
  cancel: () => void;
}

export function useConfirmGuard<K extends string = string>(
  opts: ConfirmGuardOptions = {},
): ConfirmGuard<K> {
  const armMs = opts.armMs ?? CONFIRM_ARM_DELAY_MS;
  const timeoutMs = opts.timeoutMs ?? 6000;
  const attrName = opts.attrName ?? 'data-confirm-guard';

  const [pendingKey, setPendingKey] = useState<K | null>(null);
  const [armed, setArmed] = useState(false);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (pendingKey === null) {
      setArmed(false);
      return undefined;
    }
    setArmed(false);
    armTimerRef.current = setTimeout(() => setArmed(true), armMs);
    cancelTimerRef.current = setTimeout(() => {
      setPendingKey(null);
      setArmed(false);
    }, timeoutMs);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingKey(null);
        setArmed(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.(`[${attrName}]`)) {
        setPendingKey(null);
        setArmed(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
      if (cancelTimerRef.current) clearTimeout(cancelTimerRef.current);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [pendingKey, armMs, timeoutMs, attrName]);

  return {
    pendingKey,
    armed,
    isPending: (key) => pendingKey === key,
    isArming: (key) => pendingKey === key && !armed,
    isArmed: (key) => pendingKey === key && armed,
    handleClick: (key, onConfirm) => {
      if (pendingKey === key) {
        if (!armed) return;
        setPendingKey(null);
        setArmed(false);
        onConfirm();
      } else {
        setPendingKey(key);
      }
    },
    cancel: () => {
      setPendingKey(null);
      setArmed(false);
    },
  };
}
