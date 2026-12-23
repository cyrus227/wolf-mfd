import type { AppState } from './types/appState';

// TASK-013: pure helpers that keep the 5 Hz 'state:update' IPC payload
// small. Heavy fields (history sessions, ship names, discovered
// actions, website import) rarely change, so the MFD window receives
// them only when their reference changes and the preload reconstructs
// the full AppState from its cache. The overlay never reads them, so
// it receives a slim state with those fields emptied.

export type HeavyStateFields = Pick<
  AppState, 'sessions' | 'shipData' | 'actionsState' | 'websiteImport'
>;

export type HeavyStateCache = Partial<HeavyStateFields>;

export const HEAVY_STATE_KEYS = [
  'sessions', 'shipData', 'actionsState', 'websiteImport',
] as const;

/**
 * Overlay payload: every field OverlayApp reads is preserved; heavy
 * fields it never reads are replaced with empty/lightweight values.
 * Does not mutate `state`.
 */
export function buildSlimOverlayState(state: AppState): AppState {
  return {
    ...state,
    sessions: [],
    currentSession: null,
    activeRun: null,
    shipData: { ...state.shipData, shipNames: [] },
    actionsState: { ...state.actionsState, actions: [] },
    recentAlerts: [],
    websiteImport: null,
    blackboxSummary: { count: 0, latest: null },
  };
}

/**
 * MFD payload: heavy fields whose reference is unchanged since the
 * previous send are omitted (the preload cache supplies them).
 * Does not mutate `state` or `prevSent`.
 */
export function stripUnchangedHeavyFields(
  state: AppState,
  prevSent: HeavyStateCache,
): {
  payload: Record<string, unknown>;
  nextCache: HeavyStateCache;
  omitted: (keyof HeavyStateFields)[];
} {
  const payload: Record<string, unknown> = { ...state };
  const nextCache: HeavyStateCache = { ...prevSent };
  const omitted: (keyof HeavyStateFields)[] = [];
  for (const key of HEAVY_STATE_KEYS) {
    if (key in prevSent && prevSent[key] === state[key]) {
      delete payload[key];
      omitted.push(key);
    } else {
      payload[key] = state[key];
      (nextCache as Record<string, unknown>)[key] = state[key];
    }
  }
  return { payload, nextCache, omitted };
}

/**
 * Preload side: reconstruct a full AppState from a (possibly delta)
 * payload, falling back to the cached heavy fields for omitted keys
 * and refreshing the cache with any heavy fields present.
 * Does not mutate `incoming` or `cache`.
 */
export function mergeHeavyFields(
  incoming: Record<string, unknown>,
  cache: HeavyStateCache,
): { state: AppState; nextCache: HeavyStateCache } {
  const nextCache: HeavyStateCache = { ...cache };
  const state: Record<string, unknown> = { ...incoming };
  for (const key of HEAVY_STATE_KEYS) {
    if (key in incoming) {
      (nextCache as Record<string, unknown>)[key] = incoming[key];
    } else if (key in cache) {
      state[key] = cache[key];
    }
  }
  return { state: state as unknown as AppState, nextCache };
}
