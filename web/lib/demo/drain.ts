/**
 * DEMO DATA (front end only): the demo buckets never really empty, so while one is in collection
 * mode its live weight drains on screen, the way a load cell reads while someone pours it out. Used
 * by Log Collection only when the demo layer is on. Remove with lib/demo/scenario.ts.
 */

/** Seconds from full to empty. */
const POUR_SECONDS = 30;
/** What is left clinging to the bucket. */
const LEFT_LBS = 0.3;

/** The demo bucket's live weight `now`, having started at `startLbs` at `startedAt` (ms). */
export function drainedWeight(startLbs: number, startedAt: number, now: number): number {
  // A few seconds before the pour starts, as it would take to walk up and lift the lid.
  const progress = Math.min(Math.max((now - startedAt - 4_000) / (POUR_SECONDS * 1000), 0), 1);
  const lbs = startLbs - (startLbs - Math.min(LEFT_LBS, startLbs)) * progress;
  return Math.round(lbs * 10) / 10;
}
