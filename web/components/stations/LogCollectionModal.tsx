"use client";

import { useState } from "react";
import { useBatchState } from "@/components/data/BatchStateProvider";
import { useLive } from "@/components/live/LiveProvider";
import { CheckIcon } from "@/components/icons";
import { useClubSettings } from "@/components/session/ClubSettingsProvider";
import { useSession } from "@/components/session/SessionProvider";
import {
  useStationCards,
  useStationState,
} from "@/components/stations/StationStateProvider";
import { Button, Field, inputClass, Modal } from "@/components/ui/ui";
import { batchStatusLabel } from "@/lib/batchStatus";
import { formatLbsNumber } from "@/lib/units";

interface Receipt {
  lbs: number;
  bucketName: string;
  batchNumber: string;
  batchTotal: number;
  resolvedAlert: string | null;
}

/**
 * Step 1: pick the bucket and batch, confirm the weight, save.
 * Step 2: confirmation of what changed.
 */
export default function LogCollectionModal({
  bucketId,
  onClose,
  onBackToStation,
  onLogged,
}: {
  bucketId: number;
  onClose: () => void;
  onBackToStation?: (bucketId: number) => void;
  /** Called once the collection is saved, e.g. to tick off a scheduled job */
  onLogged?: () => void;
}) {
  const { day } = useLive();
  const { user } = useSession();
  const { weight } = useClubSettings();
  const stations = useStationCards();
  const { logCollection } = useStationState();
  const { viewBatch } = useBatchState();

  const openBatches = day.batches
    .map(viewBatch)
    .filter((view) => view.batch.status === "active" || view.batch.status === "waiting");
  const defaultBatch =
    openBatches.find((view) => view.batch.status === "active") ?? openBatches[0];

  const [selectedBucket, setSelectedBucket] = useState(bucketId);
  const station = stations.find((item) => item.bucketId === selectedBucket) ?? stations[0];
  // "" means no batch yet: the collection can be assigned to one later.
  const [batchId, setBatchId] = useState(defaultBatch?.batch.id ?? "");
  const [lbs, setLbs] = useState(String(station?.currentLbs ?? ""));
  const [collectedBy, setCollectedBy] = useState(user.name);
  const [date, setDate] = useState(day.date);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const parsed = Number.parseFloat(lbs);
  const valid = Boolean(station) && Number.isFinite(parsed) && parsed > 0 && !saving;

  if (!station) {
    return (
      <Modal title="Log collection" onClose={onClose}>
        <p className="pb-6 text-muted">There are no stations yet. Add one on the Stations page first.</p>
      </Modal>
    );
  }

  function pickBucket(id: number) {
    setSelectedBucket(id);
    const next = stations.find((item) => item.bucketId === id);
    if (next) setLbs(String(next.currentLbs));
  }

  async function save() {
    if (!valid || !station) return;
    const amount = Math.round(parsed * 10) / 10;
    // Emptying the bucket clears its fill and sap-age alerts.
    const resolved = station.alerts.find(
      (alert) => alert.kind === "due" || alert.kind === "full" || alert.kind === "sapAge",
    );
    const batch = openBatches.find((view) => view.batch.id === batchId);

    setSaving(true);
    const ok = await logCollection({
      bucketId: station.bucketId,
      lbs: amount,
      batchId,
      collectedBy: collectedBy.trim() || user.name,
      date,
      note: note.trim(),
    });
    setSaving(false);
    if (!ok) return;

    onLogged?.();
    setReceipt({
      lbs: amount,
      bucketName: station.name,
      batchNumber: batch?.batch.batchNumber ?? "no batch yet",
      batchTotal: Math.round(((batch?.batch.sapInLbs ?? 0) + amount) * 10) / 10,
      resolvedAlert: resolved ? `${resolved.label} alert resolved` : null,
    });
  }

  function logAnother() {
    const next = stations.find(
      (item) => item.bucketId !== station.bucketId && item.currentLbs > 0 && !item.loggedToday,
    );
    if (next) pickBucket(next.bucketId);
    setNote("");
    setReceipt(null);
  }

  if (receipt) {
    return (
      <Modal title="Collection logged" onClose={onClose}>
        <div className="pb-6 text-center">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-accent-light text-accent-mid">
            <CheckIcon size={30} />
          </div>
          <p className="text-[15px] text-muted">
            {weight(receipt.lbs)} from {receipt.bucketName} added to {receipt.batchNumber}.
          </p>
        </div>
        <div className="mb-5 space-y-3 rounded-2xl border border-border p-5">
          {[
            ...(batchId ? [[`${receipt.batchNumber} total`, weight(receipt.batchTotal)]] : []),
            [receipt.bucketName, "Marked emptied"],
            ["Alert", receipt.resolvedAlert ?? "None open"],
          ].map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-4">
              <span className="text-muted">{label}</span>
              <span className="font-sans text-base font-semibold">{value}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-3 pb-6">
          <Button
            onClick={() =>
              onBackToStation ? onBackToStation(station.bucketId) : onClose()
            }
            className="w-full"
          >
            Back To Station
          </Button>
          <Button variant="outline" onClick={logAnother} className="w-full">
            Log Another Bucket
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Log collection"
      eyebrow="Step 1 of 2"
      onClose={onClose}
      footer={
        <div className="w-full">
          <Button onClick={save} disabled={!valid} className="w-full">
            {saving ? "Saving…" : "Save Collection"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Bucket">
          <select
            value={station.bucketId}
            onChange={(event) => pickBucket(Number(event.target.value))}
            className={inputClass}
          >
            {stations.map((item) => (
              <option key={item.bucketId} value={item.bucketId}>
                {item.shortName} · {item.treeLabel}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Batch">
          <select
            value={batchId}
            onChange={(event) => setBatchId(event.target.value)}
            className={inputClass}
          >
            <option value="">{openBatches.length === 0 ? "No open batch (assign later)" : "No batch yet"}</option>
            {openBatches.map((view) => (
              <option key={view.batch.id} value={view.batch.id}>
                {view.batch.batchNumber} · {batchStatusLabel[view.batch.status]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Weight collected (lbs)">
          <input
            type="number"
            inputMode="decimal"
            value={lbs}
            onChange={(event) => setLbs(event.target.value)}
            className={`${inputClass} py-4 font-sans text-3xl font-bold`}
          />
        </Field>
        <Button
          variant="outline"
          className="w-full border-border text-text"
          onClick={() => setLbs(String(station.currentLbs))}
        >
          Use Sensor Reading: {formatLbsNumber(station.currentLbs)} lbs
        </Button>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Collected by">
            <input
              value={collectedBy}
              onChange={(event) => setCollectedBy(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Sap looked clear."
            className={`${inputClass} resize-none`}
          />
        </Field>
      </div>
    </Modal>
  );
}
