import React, { useEffect, useRef, useState } from 'react';
import { UiLanguage, t } from '../../../shared/i18n';

// TASK-010H3: compact "?" help tooltip for Settings labels. Hover /
// focus-within reveals via CSS; click toggles (touch friendly) and closes
// on Escape or pointerdown outside. Replaces verbose inline <small> /
// <p className="note"> clutter next to setting labels.
export function HelpTip({ text, label, lang }: {
  text: string; label?: string; lang?: UiLanguage;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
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
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open ]);
  return (
    <span className={`help-tip${open ? ' open' : ''}`} ref={rootRef}>
      <button type="button" className="help-tip-btn"
        aria-label={label ?? t(lang, 'settings.helpLabel')} aria-expanded={open}
        onClick={(e) => {
          // HelpTip sits inside <label> elements; never trigger the
          // labelled control when toggling help.
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}>?</button>
      <span className="help-tip-popover" role="tooltip">{text}</span>
    </span>
  );
}
