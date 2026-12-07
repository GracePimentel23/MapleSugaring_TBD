import { sapSeasonOf, type LiveDay } from "@/lib/live/day";

/**
 * Sap moves Collections → Storage → Evaporator → Syrup.
 *
 * Every logged collection goes into storage. Sap leaves storage when someone records it going into
 * the evaporator, and the evaporator's sap becomes syrup when someone records the syrup that came
 * out. These records are front-end demo storage (lib/demo/browserStore.ts, "evaporator"); the
 * worker's batches from before Storage are read in as history so this season's numbers still add up.
 */
export interface EvaporatorEntry {
  id: string;
  kind: "sapIn" | "syrupOut";
  /** ISO date */
  date: string;
  /** ms */
  at: number;
  /** Sap into the evaporator, or syrup out of it */
  lbs: number;
  /** Syrup out only: the sap this boil used up */
  sapUsedLbs?: number;
  /** Syrup out only */
  brix?: number;
  by: string;
  note?: string;
  /** Read from one of the worker's batches; these cannot be deleted here */
  fromWorker?: boolean;
}

export interface StorageStats {
  /** Every collection this season */
  collectedLbs: number;
  /** Collected and not yet put in the evaporator */
  inStorageLbs: number;
  /** Put in the evaporator and not yet boiled down to syrup */
  inEvaporatorLbs: number;
  syrupLbs: number;
  /** Sap that has been boiled into the syrup above */
  boiledSapLbs: number;
  /** Sap to syrup, e.g. 40 for 40 : 1, or null before any syrup */
  ratio: number | null;
  avgBrix: number | null;
  /** Syrup out records */
  boils: number;
  /** Newest first */
  entries: EvaporatorEntry[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const noonOf = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

/** The worker's boiled and boiling batches, as evaporator records. */
export function workerHistory(day: LiveDay): EvaporatorEntry[] {
  return day.batches.flatMap((batch): EvaporatorEntry[] => {
    if (batch.status !== "processing" && batch.status !== "completed") return [];
    const by = batch.createdBy || "Someone";
    const sapIn: EvaporatorEntry = {
      id: `${batch.id}-in`,
      kind: "sapIn",
      date: batch.date,
      at: noonOf(batch.date),
      lbs: batch.sapInLbs,
      by,
      note: batch.batchNumber,
      fromWorker: true,
    };
    if (batch.status === "processing" || batch.syrupOutLbs <= 0) return [sapIn];
    return [
      sapIn,
      {
        id: `${batch.id}-out`,
        kind: "syrupOut",
        date: batch.date,
        at: noonOf(batch.date) + (batch.boilMinutes ?? 300) * 60_000,
        lbs: batch.syrupOutLbs,
        sapUsedLbs: batch.sapInLbs,
        brix: batch.brix || undefined,
        by,
        note: batch.batchNumber,
        fromWorker: true,
      },
    ];
  });
}

/** This season's storage and evaporator numbers from the collections and the evaporator records. */
export function storageStats(day: LiveDay, added: EvaporatorEntry[]): StorageStats {
  const season = sapSeasonOf(day.date);
  const entries = [...workerHistory(day), ...added]
    .filter((entry) => sapSeasonOf(entry.date) === season)
    .sort((a, b) => b.at - a.at);
  const collectedLbs = day.collections
    .filter((collection) => sapSeasonOf(collection.date) === season)
    .reduce((sum, collection) => sum + collection.totalLbs, 0);
  const sapIn = entries.filter((entry) => entry.kind === "sapIn").reduce((sum, entry) => sum + entry.lbs, 0);
  const outs = entries.filter((entry) => entry.kind === "syrupOut");
  const syrupLbs = outs.reduce((sum, entry) => sum + entry.lbs, 0);
  const boiledSapLbs = outs.reduce((sum, entry) => sum + (entry.sapUsedLbs ?? 0), 0);
  const graded = outs.filter((entry) => entry.brix);
  return {
    collectedLbs: round1(collectedLbs),
    inStorageLbs: round1(Math.max(collectedLbs - sapIn, 0)),
    inEvaporatorLbs: round1(Math.max(sapIn - boiledSapLbs, 0)),
    syrupLbs: round1(syrupLbs),
    boiledSapLbs: round1(boiledSapLbs),
    ratio: syrupLbs > 0 && boiledSapLbs > 0 ? boiledSapLbs / syrupLbs : null,
    avgBrix: graded.length ? graded.reduce((sum, entry) => sum + entry.brix!, 0) / graded.length : null,
    boils: outs.length,
    entries,
  };
}
