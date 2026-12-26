import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Unified MFD-themed hover tooltips (TASK-010M2B).
//
// One document-level delegation layer replaces the OS native white
// tooltip for every [data-tooltip] / [title] element in the app. While
// an element is hovered/focused its title is moved to data-mfd-title
// (so the native tooltip never appears) and restored on leave, blur,
// or unmount. SSR markup keeps the original title attributes intact.

interface TooltipState {
  text: string;
  /** Anchor rect (viewport coords) the tooltip is placed against. */
  anchor: { left: number; right: number; top: number; bottom: number };
}

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;
const TOOLTIP_ID = 'mfd-active-tooltip';

export function MfdTooltipLayer() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef<{
    el: Element; title: string | null; prevDescribedBy: string | null;
  } | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);

  useEffect(() => {
    const restore = () => {
      const current = currentRef.current;
      if (current) {
        if (current.title !== null
          && current.el.getAttribute('data-mfd-title') === current.title) {
          current.el.setAttribute('title', current.title);
          current.el.removeAttribute('data-mfd-title');
        }
        if (current.prevDescribedBy === null) {
          current.el.removeAttribute('aria-describedby');
        } else {
          current.el.setAttribute('aria-describedby', current.prevDescribedBy);
        }
      }
      currentRef.current = null;
      observerRef.current?.disconnect();
      observerRef.current = null;
    };

    const hide = () => {
      restore();
      setTip(null);
      setPos(null);
    };

    const show = (el: Element) => {
      if (currentRef.current?.el === el) return;
      restore();
      const dataText = el.getAttribute('data-tooltip');
      const title = el.getAttribute('title');
      const text = dataText ?? title;
      if (!text) {
        setTip(null);
        return;
      }
      let movedTitle: string | null = null;
      if (title !== null) {
        movedTitle = title;
        el.setAttribute('data-mfd-title', title);
        el.removeAttribute('title');
      }
      const prevDescribedBy = el.getAttribute('aria-describedby');
      const nextDescribedBy = prevDescribedBy
        ? `${prevDescribedBy} ${TOOLTIP_ID}` : TOOLTIP_ID;
      el.setAttribute('aria-describedby', nextDescribedBy);
      currentRef.current = { el, title: movedTitle, prevDescribedBy };
      // Telemetry re-renders can write a fresh title back onto the
      // hovered element; move it again so the native tooltip stays
      // suppressed and the custom text stays current.
      if (typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(() => {
          const current = currentRef.current;
          if (!current || current.el !== el) return;
          const fresh = el.getAttribute('title');
          if (fresh !== null) {
            current.title = fresh;
            el.setAttribute('data-mfd-title', fresh);
            el.removeAttribute('title');
            const rect = el.getBoundingClientRect();
            setTip({
              text: el.getAttribute('data-tooltip') ?? fresh,
              anchor: {
                left: rect.left, right: rect.right,
                top: rect.top, bottom: rect.bottom,
              },
            });
          }
        });
        observer.observe(el, { attributes: true, attributeFilter: ['title'] });
        observerRef.current = observer;
      }
      const rect = el.getBoundingClientRect();
      setPos(null);
      setTip({
        text,
        anchor: {
          left: rect.left, right: rect.right,
          top: rect.top, bottom: rect.bottom,
        },
      });
    };

    const findTarget = (node: EventTarget | null): Element | null => {
      if (!(node instanceof Element)) return null;
      return node.closest('[data-tooltip], [title]');
    };

    const onPointerOver = (e: PointerEvent) => {
      const target = findTarget(e.target);
      if (target) show(target);
    };
    const onPointerOut = (e: PointerEvent) => {
      const current = currentRef.current;
      if (!current) return;
      const related = e.relatedTarget;
      if (related instanceof Node && current.el.contains(related)) return;
      if (e.target instanceof Node && current.el.contains(e.target)) hide();
    };
    const onPointerMove = () => {
      const current = currentRef.current;
      if (current && !current.el.isConnected) hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = findTarget(e.target);
      if (target) show(target);
    };
    const onFocusOut = (e: FocusEvent) => {
      const current = currentRef.current;
      if (!current) return;
      const related = e.relatedTarget;
      if (related instanceof Node && current.el.contains(related)) return;
      hide();
    };
    const onPointerDown = () => hide();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    const onScrollOrResize = () => hide();

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      restore();
    };
  }, []);

  // Measure the rendered tooltip, then clamp inside the viewport
  // (8px margin), flipping above the anchor near the bottom edge.
  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const box = tipRef.current.getBoundingClientRect();
    const centerX = (tip.anchor.left + tip.anchor.right) / 2;
    const maxLeft = window.innerWidth - VIEWPORT_MARGIN - box.width;
    const left = Math.max(
      VIEWPORT_MARGIN, Math.min(centerX - box.width / 2, maxLeft),
    );
    let top = tip.anchor.bottom + ANCHOR_GAP;
    if (top + box.height > window.innerHeight - VIEWPORT_MARGIN) {
      top = tip.anchor.top - ANCHOR_GAP - box.height;
    }
    top = Math.max(VIEWPORT_MARGIN, top);
    setPos((prev) => (prev && prev.left === left && prev.top === top
      ? prev : { left, top }));
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={tipRef} id={TOOLTIP_ID} className="mfd-tooltip" role="tooltip"
      style={pos
        ? { left: pos.left, top: pos.top, visibility: 'visible' }
        : { left: 0, top: 0, visibility: 'hidden' }}>
      {tip.text}
    </div>
  );
}
