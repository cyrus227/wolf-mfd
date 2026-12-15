import { describe, expect, it } from 'vitest';
import {
  boundsIntersectWorkAreas, parseSavedWindowBounds, resolveWindowBounds,
  smartFirstLaunchBounds,
} from '../src/shared/windowBounds';

const landscape = { x: 0, y: 0, width: 1920, height: 1040 };
const portrait = { x: 1920, y: 0, width: 768, height: 1336 };

describe('windowBounds (TASK-008A)', () => {
  it('parses valid saved bounds and clamps min size', () => {
    expect(parseSavedWindowBounds({ x: 10, y: 20, width: 800, height: 600, maximized: true }))
      .toEqual({ x: 10, y: 20, width: 800, height: 600, maximized: true });
    expect(parseSavedWindowBounds({ x: 0, y: 0, width: 100, height: 100 }))
      .toMatchObject({ width: 480, height: 540, maximized: false });
    expect(parseSavedWindowBounds(null)).toBeNull();
    expect(parseSavedWindowBounds({ x: 'a' })).toBeNull();
    expect(parseSavedWindowBounds({ x: 0, y: 0, width: -5, height: 600 })).toBeNull();
  });

  it('restores saved bounds when still on a connected display', () => {
    const saved = { x: 2000, y: 100, width: 700, height: 1200, maximized: false };
    expect(boundsIntersectWorkAreas(saved, [landscape, portrait])).toBe(true);
    expect(resolveWindowBounds(saved, [landscape, portrait], portrait)).toEqual(saved);
  });

  it('off-screen saved bounds fall back to smart sizing', () => {
    const saved = { x: 5000, y: 100, width: 700, height: 1200, maximized: false };
    expect(boundsIntersectWorkAreas(saved, [landscape])).toBe(false);
    const resolved = resolveWindowBounds(saved, [landscape], landscape);
    expect(resolved.width).toBe(1280);
    expect(resolved.height).toBe(900);
  });

  it('portrait first launch uses full workArea up to 768x1336 (no 920 cap)', () => {
    const b = smartFirstLaunchBounds(portrait);
    expect(b).toMatchObject({ x: 1920, y: 0, width: 768, height: 1336 });
  });

  it('landscape first launch caps at 1280x900 and centers', () => {
    const b = smartFirstLaunchBounds(landscape);
    expect(b.width).toBe(1280);
    expect(b.height).toBe(900);
    expect(b.x).toBe(320);
    expect(b.y).toBe(70);
  });

  it('small workArea never exceeds display', () => {
    const b = smartFirstLaunchBounds({ x: 0, y: 0, width: 500, height: 600 });
    expect(b.width).toBeLessThanOrEqual(500);
    expect(b.height).toBeLessThanOrEqual(600);
    expect(b.width).toBeGreaterThanOrEqual(480);
    expect(b.height).toBeGreaterThanOrEqual(540);
  });
});
