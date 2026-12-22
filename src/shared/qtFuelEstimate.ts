// QT fuel arrival estimate (TASK-010R). SC 5.0 telemetry has no tank
// capacity / fuel-required / burn-rate field, so the estimate is
// derived strictly from observed consumption during the current jump.
// No marker is produced before real consumption is observed.

export interface QtFuelEstimateState {
  destinationKey: string;
  startFuelPct: number;
  startDistM: number;
  /** Estimated fuel % on arrival; null until consumption is observed. */
  estArrivalPct: number | null;
}

export function stepQtFuelEstimator(
  prev: QtFuelEstimateState | null,
  input: {
    qtState: string | null | undefined;
    destinationName: string | null | undefined;
    qtFuelPercent: number | null;
    remainingDistanceM: number | null;
  },
): QtFuelEstimateState | null {
  const { qtState, destinationName, qtFuelPercent, remainingDistanceM } = input;
  if (qtState !== 'traveling'
    || qtFuelPercent === null || !Number.isFinite(qtFuelPercent)
    || qtFuelPercent <= 0
    || remainingDistanceM === null || !Number.isFinite(remainingDistanceM)
    || remainingDistanceM <= 0) {
    return null;
  }
  const destinationKey = destinationName ?? '';
  if (prev === null || prev.destinationKey !== destinationKey) {
    return {
      destinationKey,
      startFuelPct: qtFuelPercent,
      startDistM: remainingDistanceM,
      estArrivalPct: null,
    };
  }
  const consumed = prev.startFuelPct - qtFuelPercent;
  const traveled = prev.startDistM - remainingDistanceM;
  if (consumed <= 0 || traveled <= 0) {
    return { ...prev, estArrivalPct: null };
  }
  const raw = qtFuelPercent - (consumed / traveled) * remainingDistanceM;
  return {
    ...prev,
    estArrivalPct: Math.max(0, Math.min(qtFuelPercent, raw)),
  };
}
