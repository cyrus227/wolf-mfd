import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

// TASK-021C: custom dark combobox for the per-ship profile name,
// modeled on EventLabelEditor in RecorderView.tsx. Replaces the
// native <datalist> (whose Chromium dropdown ignores the dark theme).
// Free text is always accepted; picking an option is a shortcut.

export function ShipCombobox({
  id, value, options, placeholder, ariaLabel, emptyText,
  toggleAriaLabel, onChange,
}: {
  id: string;
  value: string;
  options: string[];
  placeholder: string;
  ariaLabel?: string;
  emptyText: string;
  toggleAriaLabel: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // null = not filtering (show every option, e.g. just opened via the
  // toggle with a ship already selected); typing narrows the list.
  const [query, setQuery] = useState<string | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = `${id}-listbox`;
  const filterText = (query ?? '').toLowerCase();
  const filtered = options.filter(
    (option) => option.toLowerCase().includes(filterText),
  );

  // Outside mousedown closes; Escape at document level too, because
  // opening via the toggle can leave focus outside the wrap.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current
        && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const select = (option: string) => {
    onChange(option);
    setQuery(null);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  return (
    <span className="label-combobox-wrap ship-combobox-wrap" ref={wrapRef}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}>
      <input ref={inputRef} id={id} type="text" value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        role="combobox" aria-haspopup="listbox" aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0
          && activeIndex < filtered.length
          ? `${listboxId}-opt-${activeIndex}` : undefined}
        aria-autocomplete="list" autoComplete="off"
        className="label-combobox"
        onChange={(e) => {
          setQuery(e.target.value);
          onChange(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) {
              setOpen(true);
              setActiveIndex(filtered.length > 0 ? 0 : -1);
            } else if (filtered.length > 0) {
              setActiveIndex((idx) => (idx + 1) % filtered.length);
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) {
              setOpen(true);
              setActiveIndex(filtered.length - 1);
            } else if (filtered.length > 0) {
              setActiveIndex((idx) => (
                idx <= 0 ? filtered.length - 1 : idx - 1
              ));
            }
          } else if (open && e.key === 'Home') {
            e.preventDefault();
            setActiveIndex(filtered.length > 0 ? 0 : -1);
          } else if (open && e.key === 'End') {
            e.preventDefault();
            setActiveIndex(filtered.length - 1);
          } else if (e.key === 'Enter') {
            if (open && activeIndex >= 0
              && activeIndex < filtered.length) {
              e.preventDefault();
              select(filtered[activeIndex]);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
          }
        }} />
      <button type="button" className="label-combobox-toggle"
        aria-label={toggleAriaLabel}
        aria-haspopup="listbox"
        aria-expanded={open} aria-controls={listboxId}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!open) setQuery(null);
          setOpen((prev) => !prev);
          setActiveIndex(-1);
        }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <ul className="label-combobox-menu" id={listboxId} role="listbox"
          aria-label={ariaLabel}>
          {filtered.length === 0 ? (
            <li className="label-combobox-empty" aria-disabled="true">
              {emptyText}
            </li>
          ) : filtered.map((option, idx) => (
            <li key={option} id={`${listboxId}-opt-${idx}`}
              role="option"
              aria-selected={option === value}
              className={`label-combobox-option${idx === activeIndex ? ' is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => select(option)}>
              {option}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
