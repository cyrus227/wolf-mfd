import React, { useCallback, useEffect, useRef, useState } from 'react';
import { UiLanguage, t } from '../../../shared/i18n';

// TASK-010H3: compact "?" help tooltip for Settings labels. Hover /
// focus-within reveals via CSS; click toggles (touch friendly) and closes
// on Escape or pointerdown outside. Replaces verbose inline <small> /
// <p className="note"> clutter next to setting labels.
export function HelpTip({ text, label, lang }: {
  text: string; label?: string; lang?: UiLanguage;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);

  const reposition = useCallback(() => {
    const root = rootRef.current;
    const pop = popRef.current;
    if (!root || !pop || typeof window === 'undefined') return;
    const rect = root.getBoundingClientRect();
    const popW = Math.min(300, pop.offsetWidth || 260, window.innerWidth - 16);
    const popH = pop.offsetHeight || 64;
    const margin = 8;
    let left = rect.left - 6;
    if (left + popW > window.innerWidth - margin) {
      left = window.innerWidth - popW - margin;
    }
    if (left < margin) left = margin;
    let top = rect.bottom + 6;
    if (top + popH > window.innerHeight - margin && rect.top - popH - 6 >= margin) {
      top = rect.top - popH - 6;
    } else if (top + popH > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - popH - margin);
    }
    setPos({ left: Math.round(left), top: Math.round(top) });
  }, []);

  useEffect(() => {
    if (!open) return;
    reposition();
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        // Blur so :focus-within does not keep the popover visible.
        const active = document.activeElement as HTMLElement | null;
        if (active && rootRef.current?.contains(active)) active.blur?.();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, reposition]);
  return (
    <span className={`help-tip${open ? ' open' : ''}`} ref={rootRef}
      onMouseEnter={reposition} onFocus={reposition}>
      <button type="button" className="help-tip-btn"
        aria-label={label ?? t(lang, 'settings.helpLabel')} aria-expanded={open}
        onClick={(e) => {
          // HelpTip sits inside <label> elements; never trigger the
          // labelled control when toggling help.
          e.preventDefault();
          e.stopPropagation();
          reposition();
          setOpen((v) => !v);
        }}>?</button>
      <span ref={popRef} className="help-tip-popover" role="tooltip"
        style={pos ? { position: 'fixed', left: pos.left, top: pos.top } : undefined}>
        {text}
      </span>
    </span>
  );
}

