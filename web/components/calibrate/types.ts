/** GET /calibration (worker/src/calibration.js). */
export interface CalibrationState {
  stations: { bucketId: number; name: string; nodeCode: string | null }[];
  /** Every scale board name the system has heard, so a new board can get the next free one. */
  nodeCodes: string[];
  station: {
    bucketId: number;
    name: string;
    nodeCode: string | null;
    online: boolean;
    lastSeen: string | null;
    rssi: number | null;
    tareLbs: number;
    calibrationFactor: number;
    capacityLbs: number;
    weightLbs: number | null;
    exactWeightLbs: number | null;
    measuredAt: string | null;
    /** Heard from in the last 30 seconds */
    fresh: boolean;
    /** The last 3 readings agree */
    settled: boolean;
    driftLbsPerMin: number | null;
    nodeCalibrated: boolean;
    recent: { at: string; lbs: number }[];
  } | null;
  calibration: {
    points: {
      id: number;
      label: string | null;
      knownLbs: number;
      measuredLbs: number;
      readsLbs: number;
      errorLbs: number;
      factor: number;
      at: string;
    }[];
    suggestedFactor: number | null;
    fitFactor: number | null;
  } | null;
}
