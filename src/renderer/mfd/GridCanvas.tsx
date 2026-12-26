import React, { useRef, useState } from 'react';
import { GripVertical, X } from 'lucide-react';
import {
  GridItemLayout, GridSpec,
  hideGridItem, moveGridItem, resizeGridItem, restoreGridItem,
} from '../../shared/gridLayout';
import { UiLanguage, t } from '../../shared/i18n';

// Grid-snapping canvas (TASK-010J). Locked: zero handlers, zero edit
// chrome, children keep their native clicks / right-clicks / press-hold.
// Unlocked: drag grip + hide + corner resize per item, snap ghost
// preview, commit via onChange only on pointerup (no IPC spam).

interface DragState {
  id: string;
  kind: 'move' | 'resize';
  startClientX: number;
  startClientY: number;
  cellW: number;
  cellH: number;
  origin: GridItemLayout;
}

interface Preview {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  valid: boolean;
}

export interface GridCanvasProps {
  spec: GridSpec;
  items: GridItemLayout[];
  editMode: boolean;
  className?: string;
  ariaLabel?: string;
  labels: Record<string, string>;
  lang?: UiLanguage;
  /** Inner decks: suppress child triggers and show restore chips inline. */
  compact?: boolean;
  onChange: (items: GridItemLayout[]) => void;
  renderItem: (item: GridItemLayout) => React.ReactNode;
}

export function GridCanvas({
  spec, items, editMode, className, ariaLabel, labels, lang, compact, onChange, renderItem,
}: GridCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const rows = spec.fixedRows ?? spec.rows;
  const visible = items.filter((i) => !i.hidden);
  // TASK-010K scrollable mode (fixedRows null): auto-height rows grow
  // with content and downward drag/resize is not capped at spec.rows.
  const scrollable = spec.fixedRows === null;
  const dynamicRows = scrollable
    ? Math.max(spec.rows, ...visible.map((i) => i.y + i.h))
    : rows;
  const hidden = items.filter((i) => i.hidden);

  const computeResult = (drag: DragState, clientX: number, clientY: number) => {
    const dx = Math.round((clientX - drag.startClientX) / drag.cellW);
    const dy = Math.round((clientY - drag.startClientY) / drag.cellH);
    if (drag.kind === 'move') {
      const x = drag.origin.x + dx;
      const y = drag.origin.y + dy;
      return {
        result: moveGridItem(items, drag.id, x, y, spec),
        rect: { x, y, w: drag.origin.w, h: drag.origin.h },
      };
    }
    const w = drag.origin.w + dx;
    const h = drag.origin.h + dy;
    return {
      result: resizeGridItem(items, drag.id, w, h, spec),
      rect: { x: drag.origin.x, y: drag.origin.y, w, h },
    };
  };

  const startDrag = (
    e: React.PointerEvent, item: GridItemLayout, kind: DragState['kind'],
  ) => {
    if (!editMode || e.button !== 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).focus?.();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    // Cell step includes the grid gap so snapping tracks the pointer
    // accurately across the full canvas, not just near the origin.
    const style = containerRef.current
      ? getComputedStyle(containerRef.current) : null;
    const gapX = Number.parseFloat(style?.columnGap ?? '') || 0;
    const gapY = Number.parseFloat(style?.rowGap ?? '') || 0;
    dragRef.current = {
      id: item.id, kind,
      startClientX: e.clientX, startClientY: e.clientY,
      cellW: (rect.width + gapX) / spec.cols,
      cellH: scrollable
        ? Math.max(48, (rect.height + gapY) / dynamicRows)
        : (rect.height + gapY) / rows,
      origin: { ...item },
    };
    setPreview({
      id: item.id, x: item.x, y: item.y, w: item.w, h: item.h, valid: true,
    });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { result, rect } = computeResult(drag, e.clientX, e.clientY);
    // Clamp the ghost fully into the grid for display (position first,
    // then size against the remaining tracks) so out-of-bounds hover
    // never creates implicit CSS grid tracks; validity uses raw rect.
    const x = Math.max(0, Math.min(rect.x, spec.cols - 1));
    const y = Math.max(
      0, Math.min(rect.y, scrollable ? dynamicRows + 2 : rows - 1),
    );
    setPreview({
      id: drag.id, x, y,
      w: Math.max(1, Math.min(rect.w, spec.cols - x)),
      h: Math.max(1, scrollable
        ? Math.min(rect.h, Math.max(drag.origin.h, dynamicRows + 2 - y))
        : Math.min(rect.h, rows - y)),
      valid: result.ok,
    });
  };

  const endDrag = (e: React.PointerEvent, commit: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setPreview(null);
    if (!drag || !commit) return;
    // A plain click (no cell movement) must not commit a no-op layout
    // update / settings write.
    const dx = Math.round((e.clientX - drag.startClientX) / drag.cellW);
    const dy = Math.round((e.clientY - drag.startClientY) / drag.cellH);
    if (dx === 0 && dy === 0) return;
    const { result } = computeResult(drag, e.clientX, e.clientY);
    if (result.ok) onChange(result.items);
  };

  const restore = (id: string) => {
    const result = restoreGridItem(items, id, spec);
    if (result.ok) onChange(result.items);
  };

  const nudgeItem = (
    e: React.KeyboardEvent, item: GridItemLayout, kind: 'move' | 'resize',
  ) => {
    const delta = e.key === 'ArrowLeft' ? [-1, 0]
      : e.key === 'ArrowRight' ? [1, 0]
      : e.key === 'ArrowUp' ? [0, -1]
      : e.key === 'ArrowDown' ? [0, 1]
      : null;
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    const [dx, dy] = delta;
    if (kind === 'move') {
      let result = moveGridItem(items, item.id, item.x + dx, item.y + dy, spec);
      if (!result.ok) {
        const maxSteps = dx !== 0 ? spec.cols : (spec.fixedRows ?? dynamicRows + 2);
        for (let step = 2; step <= maxSteps; step += 1) {
          const nx = item.x + dx * step;
          const ny = item.y + dy * step;
          if (nx < 0 || ny < 0 || nx + item.w > spec.cols) break;
          if (spec.fixedRows !== null && ny + item.h > spec.fixedRows) break;
          const next = moveGridItem(items, item.id, nx, ny, spec);
          if (next.ok) {
            result = next;
            break;
          }
        }
      }
      if (result.ok) onChange(result.items);
      return;
    }
    const result = resizeGridItem(items, item.id, item.w + dx, item.h + dy, spec);
    if (result.ok) onChange(result.items);
  };

  return (
    <>
      <div ref={containerRef}
        className={`${className ?? ''} grid-canvas${compact ? ' grid-canvas-compact' : ''}`
          + `${scrollable ? ' grid-canvas-scroll' : ''}`
          + `${editMode ? ' grid-editing' : ''}`}
        aria-label={ariaLabel}
        style={{
          gridTemplateColumns: `repeat(${spec.cols}, minmax(0, 1fr))`,
          gridTemplateRows: scrollable
            ? `repeat(${dynamicRows}, minmax(56px, auto))`
            : `repeat(${rows}, minmax(0, 1fr))`,
          gridAutoRows: scrollable ? 'minmax(56px, auto)' : undefined,
          ['--grid-cols' as string]: spec.cols,
          ['--grid-rows' as string]: dynamicRows,
        } as React.CSSProperties}>
        {editMode && <div className="grid-guides" aria-hidden="true" />}
        {visible.map((item) => (
          <div key={item.id} className="grid-item" data-grid-id={item.id}
            style={{
              gridColumn: `${item.x + 1} / span ${item.w}`,
              gridRow: `${item.y + 1} / span ${item.h}`,
              ['--gi-col' as string]: `${item.x + 1} / span ${item.w}`,
              ['--gi-row' as string]: `${item.y + 1} / span ${item.h}`,
            } as React.CSSProperties}
            onPointerDownCapture={editMode && compact ? (e) => {
              // Inner deck: route pointer to drag/resize, suppress the
              // child's action/emote trigger (incl. press-and-hold).
              const action = (e.target as HTMLElement)
                .closest?.('[data-grid-action]')?.getAttribute('data-grid-action');
              if (action === 'hide') return;
              if (action === 'resize') { startDrag(e, item, 'resize'); return; }
              startDrag(e, item, 'move');
            } : undefined}
            onClickCapture={editMode && compact ? (e) => {
              const action = (e.target as HTMLElement)
                .closest?.('[data-grid-action]')?.getAttribute('data-grid-action');
              if (action !== 'hide') { e.preventDefault(); e.stopPropagation(); }
            } : undefined}
            onContextMenuCapture={editMode && compact ? (e) => {
              e.preventDefault(); e.stopPropagation();
            } : undefined}
            onKeyDownCapture={editMode && compact ? (e) => {
              // Focused inner buttons must not trigger via Space/Enter
              // while editing; edit chrome keeps keyboard activation.
              if (e.key !== ' ' && e.key !== 'Enter') return;
              const action = (e.target as HTMLElement)
                .closest?.('[data-grid-action]')?.getAttribute('data-grid-action');
              if (!action) { e.preventDefault(); e.stopPropagation(); }
            } : undefined}
            onPointerMove={editMode ? onPointerMove : undefined}
            onPointerUp={editMode ? (e) => endDrag(e, true) : undefined}
            onPointerCancel={editMode ? (e) => endDrag(e, false) : undefined}>
            {renderItem(item)}
            {editMode && (
              <>
                <button type="button" className="grid-grip" data-grid-action="drag"
                  aria-label={t(lang, 'grid.dragAria', { label: labels[item.id] ?? item.id })}
                  title={t(lang, 'grid.dragTitle')}
                  onPointerDown={(e) => startDrag(e, item, 'move')}
                  onKeyDown={(e) => nudgeItem(e, item, 'move')}>
                  <GripVertical size={compact ? 11 : 14} aria-hidden="true" />
                </button>
                <button type="button" className="grid-hide" data-grid-action="hide"
                  aria-label={t(lang, 'grid.hideAria', { label: labels[item.id] ?? item.id })}
                  title={t(lang, 'grid.hideTitle')}
                  onClick={() => onChange(hideGridItem(items, item.id).items)}>
                  <X size={compact ? 11 : 13} aria-hidden="true" />
                </button>
                <button type="button" className="grid-resize" data-grid-action="resize"
                  aria-label={t(lang, 'grid.resizeAria', { label: labels[item.id] ?? item.id })}
                  title={t(lang, 'grid.resizeTitle')}
                  onPointerDown={(e) => startDrag(e, item, 'resize')}
                  onKeyDown={(e) => nudgeItem(e, item, 'resize')} />
              </>
            )}
          </div>
        ))}
        {editMode && preview && (
          <div aria-hidden="true"
            className={preview.valid ? 'grid-preview-valid' : 'grid-preview-invalid'}
            style={{
              gridColumn: `${preview.x + 1} / span ${preview.w}`,
              gridRow: `${preview.y + 1} / span ${preview.h}`,
            }} />
        )}
      </div>
      {editMode && compact && hidden.length > 0 && (
        <div className="grid-restore-row">
          {hidden.map((item) => {
            const canRestore = restoreGridItem(items, item.id, spec).ok;
            return (
              <button key={item.id} type="button" className="grid-restore-chip"
                disabled={!canRestore}
                title={canRestore ? t(lang, 'app.restore') : t(lang, 'app.noSpace')}
                onClick={() => restore(item.id)}>
                + {labels[item.id] ?? item.id}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

