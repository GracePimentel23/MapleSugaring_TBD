"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useLive } from "@/components/live/LiveProvider";
import { useSession } from "@/components/session/SessionProvider";
import { useBrowserList } from "@/lib/demo/browserStore";
import { storageStats, type EvaporatorEntry, type StorageStats } from "@/lib/selectors/storage";

interface StorageValue {
  stats: StorageStats;
  /** Sap taken out of storage and put in the evaporator */
  addSapIn: (lbs: number, note: string) => void;
  /** Syrup off the evaporator, and how much of the evaporator's sap it used */
  addSyrupOut: (entry: { lbs: number; sapUsedLbs: number; brix?: number; note: string }) => void;
  /** Undo a record made in this browser */
  remove: (id: string) => void;
}

const StorageContext = createContext<StorageValue | null>(null);

/** Storage and the evaporator (see lib/selectors/storage.ts). */
export default function StorageProvider({ children }: { children: ReactNode }) {
  const { day } = useLive();
  const { user } = useSession();
  const [added, setAdded] = useBrowserList<EvaporatorEntry>("evaporator");

  const record = useCallback(
    (entry: Omit<EvaporatorEntry, "id" | "date" | "at" | "by">) => {
      const at = Date.now();
      setAdded((current) => [...current, { ...entry, id: `e${at}`, date: day.date, at, by: user.name }]);
    },
    [setAdded, day.date, user.name],
  );

  const addSapIn = useCallback<StorageValue["addSapIn"]>(
    (lbs, note) => record({ kind: "sapIn", lbs, note: note || undefined }),
    [record],
  );

  const addSyrupOut = useCallback<StorageValue["addSyrupOut"]>(
    ({ lbs, sapUsedLbs, brix, note }) => record({ kind: "syrupOut", lbs, sapUsedLbs, brix, note: note || undefined }),
    [record],
  );

  const remove = useCallback(
    (id: string) => setAdded((current) => current.filter((entry) => entry.id !== id)),
    [setAdded],
  );

  const stats = useMemo(() => storageStats(day, added), [day, added]);
  const value = useMemo(() => ({ stats, addSapIn, addSyrupOut, remove }), [stats, addSapIn, addSyrupOut, remove]);

  return <StorageContext.Provider value={value}>{children}</StorageContext.Provider>;
}

export function useStorage(): StorageValue {
  const context = useContext(StorageContext);
  if (!context) {
    throw new Error("useStorage must be used inside StorageProvider");
  }
  return context;
}
