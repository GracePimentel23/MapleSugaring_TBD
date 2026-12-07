"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLive } from "@/components/live/LiveProvider";
import { CheckIcon, CloseIcon, PlusIcon, SnowflakeIcon } from "@/components/icons";
import { useClubSettings } from "@/components/session/ClubSettingsProvider";
import { useSession } from "@/components/session/SessionProvider";
import { useEmptyingNow } from "@/components/stations/EmptyingBanner";
import {
  useStationCards,
  useStationState,
  type CollectionEntry,
  type EmptyingSession,
} from "@/components/stations/StationStateProvider";
import PersonPicker from "@/components/ui/PersonPicker";
import Select from "@/components/ui/Select";
import { Button, cx, Field, inputClass, Modal, Steps } from "@/components/ui/ui";
import { drainedWeight } from "@/lib/demo/drain";
import { monthDay } from "@/lib/time";
import type { Collection, StationView } from "@/lib/types/schema";

/**
 * Opened from an alert's Start Collection: the bucket being emptied, its weight before emptying,
 * and the collection the sap goes into (null starts a new one).
 */
export interface GuidedCollection {
  bucketId: number;
  lbs: number;
  into: Collection | null;
}

/** A difference past this between the opening and live weight asks whether ice came out too. */
const ICE_CHECK_LBS = 1;
/** Live weight has to drop at least this much before it counts as poured out. */
const POURED_LBS = 0.5;

/** Collection mode's colors, the same blue as the Emptying banner and the "Being emptied" badge. */
const MODE = { bg: "#E4ECF2", text: "#2E4A62", bar: "#7E98B0" };

/** A bucket picked to empty. */
interface Picked {
  bucketId: number;
  /** Its weight when this window opened (or when collection mode started) */
  initialLbs: number;
  /** Typed by hand; otherwise the amount follows the live weight */
  typed: string | null;
  /** Asked once the weight has moved more than a pound */
  ice: "unasked" | "no" | "yes";
  iceLbs: string;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const parse = (value: string) => {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) && number >= 0 ? round1(number) : null;
};

/** Buckets you can log from: ones whose sensor is working (no signal or a sensor fault are left out). */
function canLogFrom(station: StationView): boolean {
  return station.status !== "offline" && !station.alerts.some((alert) => alert.kind === "sensor");
}

/** Re-renders every second while `active`, so the live weights and countdown keep moving. */
function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** "Collection mode" chip: a pulsing blue dot and the words. */
function ModeChip() {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold"
      style={{ background: "white", color: MODE.text }}
    >
      <span className="relative flex h-2 w-2">
        <span
          className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden"
          style={{ background: MODE.bar }}
        />
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: MODE.text }} />
      </span>
      Collection mode
    </span>
  );
}

/**
 * The opening weight against the live one: the bar fills as the bucket is poured out, and the
 * difference is what gets logged.
 */
function DeltaBar({ initial, live, inMode }: { initial: number; live: number; inMode: boolean }) {
  const { weight } = useClubSettings();
  const difference = round1(initial - live);
  const percent = initial > 0 ? Math.min(Math.max((difference / initial) * 100, 0), 100) : 0;
  return (
    <div className="mt-2.5">
      <div className="grid grid-cols-3 gap-2 text-sm">
        <span>
          <span className="block text-muted">When opened</span>
          <span className="font-sans font-semibold tabular-nums">{weight(initial, true, true)}</span>
        </span>
        <span>
          <span className="flex items-center gap-1.5 text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-status-online" aria-hidden="true" />
            Live
          </span>
          <span className="font-sans font-semibold tabular-nums">{weight(live, true, true)}</span>
        </span>
        <span className="text-right">
          <span className="block text-muted">Difference</span>
          <span className="font-sans font-semibold tabular-nums" style={{ color: MODE.text }}>
            {difference > 0 ? "−" : difference < 0 ? "+" : ""}
            {weight(Math.abs(difference), true, true)}
          </span>
        </span>
      </div>
      <div
        className="mt-2 h-2.5 overflow-hidden rounded-full"
        style={{ background: inMode ? "white" : "var(--color-progress-track)" }}
        role="meter"
        aria-label="Poured out so far"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{ width: `${percent}%`, background: MODE.bar }}
        />
      </div>
    </div>
  );
}

/**
 * Log a collection: pick one or more buckets, and the sap goes into storage (Data > Storage). Each
 * live bucket shows its weight when the window opened against its live weight; the difference is
 * what gets logged, and a change of more than a pound asks whether ice came out with the sap.
 * Buckets in collection mode (Start Collection) are tinted blue. "Log Another Bucket" afterwards
 * adds to the same collection instead of starting a new one.
 */
export default function LogCollectionModal({
  bucketId,
  onClose,
  guided,
}: {
  bucketId: number | null;
  onClose: () => void;
  guided?: GuidedCollection;
}) {
  const { day, demo } = useLive();
  const { user, members, grants, can } = useSession();
  const { weight } = useClubSettings();
  const stations = useStationCards();
  const { logCollection, addToCollection, finishEmptying, emptying } = useStationState();
  const emptyingNow = useEmptyingNow();

  const eligible = stations.filter(canLogFrom);
  const hiddenCount = stations.length - eligible.length;
  const startWith = eligible.find((station) => station.bucketId === bucketId);
  const sessionFor = (id: number): EmptyingSession | undefined => emptying.find((item) => item.bucketId === id);

  const pick = (station: StationView, lbs?: number): Picked => ({
    bucketId: station.bucketId,
    initialLbs: lbs ?? sessionFor(station.bucketId)?.lbs ?? station.currentLbs,
    typed: null,
    ice: "unasked",
    iceLbs: "",
  });

  const [picked, setPicked] = useState<Picked[]>(() => {
    const guidedStation = guided ? stations.find((station) => station.bucketId === guided.bucketId) : undefined;
    if (guidedStation) return [pick(guidedStation, guided!.lbs)];
    return startWith ? [pick(startWith)] : [];
  });
  const [collectedBy, setCollectedBy] = useState(user.name);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // After the first save: the collection, and every bucket in it so far.
  // Adding to an existing collection (from Start Collection) starts out as if it had been saved.
  const [saved, setSaved] = useState<{ id: string; entries: CollectionEntry[] } | null>(
    guided?.into
      ? {
          id: guided.into.id,
          entries: guided.into.entries.map((entry) => ({
            bucketId: entry.bucketId,
            lbs: entry.lbs,
            collectedBy: entry.collectedBy,
          })),
        }
      : null,
  );
  const [showReceipt, setShowReceipt] = useState(false);

  const stationFor = (id: number) => stations.find((station) => station.bucketId === id);
  const inMode = (id: number) => stationFor(id)?.status === "emptying" || !!sessionFor(id);
  const now = useTick(picked.some((item) => inMode(item.bucketId)));

  /** The live weight: the sensor's latest reading, or in the demo, a bucket being poured out. */
  function liveOf(item: Picked): number {
    const station = stationFor(item.bucketId);
    const session = sessionFor(item.bucketId);
    if (demo && session) return drainedWeight(session.lbs, session.startedAt, now);
    return station?.currentLbs ?? item.initialLbs;
  }

  /** What one bucket adds to storage, and whether it still needs the ice question answered. */
  function amountOf(item: Picked) {
    const live = liveOf(item);
    const difference = round1(item.initialLbs - live);
    const askIce = Math.abs(difference) > ICE_CHECK_LBS;
    const ice = item.ice === "yes" ? (parse(item.iceLbs) ?? 0) : 0;
    // Poured out: the difference. Not yet: the opening weight, as before the live weight existed.
    const poured = difference >= POURED_LBS ? difference : item.initialLbs;
    const auto = round1(Math.max(poured - ice, 0));
    const lbs = item.typed !== null ? (parse(item.typed) ?? 0) : auto;
    const iceReady = !askIce || item.ice === "no" || (item.ice === "yes" && (parse(item.iceLbs) ?? 0) > 0);
    return { live, difference, askIce, ice, lbs, iceReady };
  }

  // Anyone whose role may log collections, and whose account is active.
  const collectors = members
    .filter((member) => member.status === "active" && (grants[member.role]?.includes("collections:log") ?? true))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Adding to a collection already logged is an edit on the worker, which Managers and up may do.
  const canAddMore = can("collections:edit");
  const savedIds = new Set(saved?.entries.map((entry) => entry.bucketId) ?? []);
  const choices = eligible.filter(
    (station) => !savedIds.has(station.bucketId) && !picked.some((item) => item.bucketId === station.bucketId),
  );
  const amounts = picked.map(amountOf);
  const entries: CollectionEntry[] = picked.map((item, index) => ({
    bucketId: item.bucketId,
    lbs: amounts[index]!.lbs,
    collectedBy: collectedBy.trim() || user.name,
  }));
  const waitingOnIce = amounts.some((amount) => !amount.iceReady);
  const valid = entries.length > 0 && entries.every((entry) => entry.lbs > 0) && !waitingOnIce && !saving;
  const update = (id: number, change: Partial<Picked>) =>
    setPicked((current) => current.map((item) => (item.bucketId === id ? { ...item, ...change } : item)));

  function addBucket(id: number) {
    const station = stationFor(id);
    if (station) setPicked((current) => [...current, pick(station)]);
  }

  async function save() {
    if (!valid) return;
    setSaving(true);
    // Ice that came out with the sap is not sap: say so in the note, per bucket.
    const iceNote = picked
      .map((item, index) => ({ item, ice: amounts[index]!.ice }))
      .filter(({ ice }) => ice > 0)
      .map(({ item, ice }) => `${ice} lbs of ice removed from ${stationFor(item.bucketId)?.name ?? "a bucket"}`)
      .join(". ");
    if (saved) {
      const ok = await addToCollection(saved.id, [...saved.entries, ...entries]);
      setSaving(false);
      if (!ok) return;
      setSaved({ id: saved.id, entries: [...saved.entries, ...entries] });
    } else {
      const id = await logCollection({
        entries,
        loggedBy: collectedBy.trim() || user.name,
        // Always today: a collection is logged when it happens.
        date: day.date,
        note: [note.trim(), iceNote].filter(Boolean).join(". "),
      });
      setSaving(false);
      if (!id) return;
      setSaved({ id, entries });
    }
    if (guided) {
      const amount = entries.find((entry) => entry.bucketId === guided.bucketId)?.lbs ?? guided.lbs;
      const target = guided.into
        ? `Collection #${String(guided.into.collectionNumber).padStart(2, "0")}`
        : "a new collection";
      finishEmptying(guided.bucketId, `Emptied, ${amount} lbs into ${target}`);
    }
    setPicked([]);
    setShowReceipt(true);
  }

  if (stations.length === 0) {
    return (
      <Modal title="Log Collection" onClose={onClose}>
        <p className="pb-6 text-muted">There are no stations yet. Add one on the Stations page first.</p>
      </Modal>
    );
  }

  if (showReceipt && saved) {
    const total = saved.entries.reduce((sum, entry) => sum + entry.lbs, 0);
    return (
      <Modal
        title="Collection Logged"
        width="lg"
        onClose={onClose}
        footer={
          <>
            {choices.length > 0 && canAddMore ? (
              <Button variant="outline" onClick={() => setShowReceipt(false)}>
                Log Another Bucket
              </Button>
            ) : null}
            <Button onClick={onClose}>Done</Button>
          </>
        }
      >
        <div className="pb-2 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent-light text-accent-mid">
            <CheckIcon size={30} />
          </div>
          <p className="text-body text-muted">
            {weight(round1(total))} from {saved.entries.length} bucket
            {saved.entries.length === 1 ? "" : "s"}, added to{" "}
            <Link href="/data/storage" onClick={onClose} className="font-semibold text-accent-mid hover:underline">
              storage
            </Link>
            .
          </p>
        </div>
        <ul className="my-5 divide-y divide-border rounded-2xl border border-border px-5">
          {saved.entries.map((entry) => (
            <li key={entry.bucketId} className="flex items-center justify-between gap-4 py-3">
              <span>
                <span className="block font-sans text-body font-semibold">{stationFor(entry.bucketId)?.name}</span>
                <span className="block text-sm text-muted">Marked emptied</span>
              </span>
              <span className="font-sans text-base font-semibold">{weight(entry.lbs)}</span>
            </li>
          ))}
        </ul>
        {choices.length > 0 && canAddMore ? (
          <p className="pb-2 text-sm text-muted">Log Another Bucket adds it to this same collection.</p>
        ) : null}
      </Modal>
    );
  }

  const bucketName = guided ? stationFor(guided.bucketId)?.name : null;
  const guidedTimer = guided ? emptyingNow.find((item) => item.session.bucketId === guided.bucketId) : undefined;
  return (
    <Modal
      title={saved ? "Add to Collection" : "Log Collection"}
      eyebrow={
        guided
          ? `Emptying ${bucketName ?? "the bucket"}`
          : saved
            ? `${saved.entries.length} bucket${saved.entries.length === 1 ? "" : "s"} logged so far`
            : undefined
      }
      width="lg"
      onClose={onClose}
      footer={
        <div className="w-full">
          {waitingOnIce ? (
            <p className="mb-2 text-center text-sm text-muted">Answer the ice question to save.</p>
          ) : null}
          <Button onClick={save} disabled={!valid} className="w-full">
            {saving ? "Saving…" : guided ? "Finished Collection" : saved ? "Add to Collection" : "Save Collection"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {guided ? (
          <div className="overflow-hidden rounded-xl" style={{ background: MODE.bg, color: MODE.text }}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/70 px-4 py-2.5">
              <ModeChip />
              <span className="text-sm">
                {guidedTimer && guidedTimer.paused ? (
                  <>
                    Weight alerts paused ·{" "}
                    <span className="font-semibold tabular-nums">{guidedTimer.leftLabel}</span> left
                  </>
                ) : (
                  "Weight alerts are back on"
                )}
              </span>
            </div>
            <div className="px-4 py-3">
              <Steps
                current={1}
                items={[
                  "Collection started: weight alerts are paused.",
                  `Empty ${bucketName ?? "the bucket"} into the collection barrel.`,
                  <>
                    Put the bucket back and press <span className="font-semibold">Finished Collection</span>.
                  </>,
                ]}
              />
            </div>
          </div>
        ) : null}

        {/* Emptying one bucket from its alert: that is the only bucket here, so no picker. A plain
            Log Collection can take several buckets, because one trip often empties a few into the
            same barrel, and they belong in one collection. */}
        {guided ? null : (
          <Field
            label={picked.length ? "Buckets" : "Bucket"}
            required
            hint={hiddenCount > 0 ? "Buckets with no signal or a sensor fault are not listed." : undefined}
          >
            <Select
              label={picked.length ? "Add another bucket" : "Choose bucket"}
              value=""
              onChange={(value) => value && addBucket(Number(value))}
              disabled={choices.length === 0}
              icon={picked.length ? <PlusIcon size={16} /> : undefined}
              placeholder={
                choices.length === 0 ? "No other buckets to add" : picked.length ? "Add another bucket" : "Choose bucket"
              }
              options={choices.map((station) => ({
                value: String(station.bucketId),
                label: station.name,
                detail: inMode(station.bucketId)
                  ? `${station.location} · in collection mode`
                  : `${station.location} · last reading ${weight(station.currentLbs, true, true)}`,
              }))}
            />
          </Field>
        )}

        <div>
          <span className="mb-1.5 block text-sm text-muted">Sap collected</span>
          {picked.length === 0 ? (
            // Greyed out until a bucket is chosen: its weights fill this in.
            <div className="rounded-xl border border-dashed border-border bg-bg px-4 py-4 text-sm text-muted">
              Choose a bucket and its live weight shows here.
            </div>
          ) : (
            <ul className="space-y-2">
              {picked.map((item, index) => {
                const station = stationFor(item.bucketId);
                const amount = amounts[index]!;
                const mode = inMode(item.bucketId);
                return (
                  <li
                    key={item.bucketId}
                    className={cx("rounded-xl px-4 py-3", mode ? "ring-1" : "bg-bg")}
                    style={mode ? { background: MODE.bg, ["--tw-ring-color" as string]: `${MODE.bar}66` } : undefined}
                  >
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="truncate font-sans text-body font-semibold">{station?.name}</span>
                          {mode ? <ModeChip /> : null}
                        </span>
                        <span className="block truncate text-sm text-muted">
                          {item.typed !== null
                            ? "Typed by hand"
                            : amount.difference >= POURED_LBS
                              ? `The difference${amount.ice ? `, less ${weight(amount.ice)} of ice` : ""}`
                              : "Weight before emptying"}
                        </span>
                      </span>
                      <label className="flex w-32 items-baseline gap-1 rounded-xl border border-border bg-white px-3 py-1.5 focus-within:border-accent-mid">
                        <input
                          type="number"
                          inputMode="decimal"
                          aria-label={`Sap from ${station?.name}`}
                          value={item.typed ?? String(amount.lbs)}
                          onChange={(event) => update(item.bucketId, { typed: event.target.value })}
                          className="w-full min-w-0 bg-transparent text-right font-sans text-lg font-semibold outline-none"
                        />
                        <span className="text-sm text-muted">lbs</span>
                      </label>
                      {guided?.bucketId === item.bucketId ? null : (
                        <button
                          type="button"
                          aria-label={`Remove ${station?.name}`}
                          onClick={() =>
                            setPicked((current) => current.filter((entry) => entry.bucketId !== item.bucketId))
                          }
                          className="rounded-lg p-1 text-muted hover:bg-white hover:text-text"
                        >
                          <CloseIcon size={16} />
                        </button>
                      )}
                    </div>

                    <DeltaBar initial={item.initialLbs} live={amount.live} inMode={mode} />

                    {item.typed !== null ? (
                      <button
                        type="button"
                        onClick={() => update(item.bucketId, { typed: null })}
                        className="mt-2 text-sm font-medium text-accent-mid hover:underline"
                      >
                        Use the live difference again
                      </button>
                    ) : null}

                    {amount.askIce ? (
                      <div className="mt-3 rounded-xl border border-attention-border bg-white px-3.5 py-3">
                        <p className="flex items-center gap-2 font-sans text-body font-semibold">
                          <SnowflakeIcon size={18} className="shrink-0 text-[#2E4A62]" />
                          Was any ice removed?
                        </p>
                        <p className="mt-0.5 text-sm text-muted">
                          The weight changed by {weight(Math.abs(amount.difference))} since this opened. Ice
                          thrown out is not sap, so it should not count.
                        </p>
                        <div className="mt-2.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Was any ice removed?">
                          {(
                            [
                              ["no", "No, all sap"],
                              ["yes", "Yes, some ice"],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={value}
                              type="button"
                              role="radio"
                              aria-checked={item.ice === value}
                              onClick={() => update(item.bucketId, { ice: value, typed: null })}
                              className={cx(
                                "rounded-xl border px-3.5 py-1.5 font-sans text-sm font-semibold transition-colors",
                                item.ice === value
                                  ? "border-accent bg-accent text-white"
                                  : "border-border bg-white hover:border-accent/40",
                              )}
                            >
                              {label}
                            </button>
                          ))}
                          {item.ice === "yes" ? (
                            <label className="flex w-40 items-baseline gap-1 rounded-xl border border-border bg-white px-3 py-1.5 focus-within:border-accent-mid">
                              <input
                                type="number"
                                inputMode="decimal"
                                aria-label={`Ice removed from ${station?.name}`}
                                placeholder="Ice weight"
                                value={item.iceLbs}
                                onChange={(event) => update(item.bucketId, { iceLbs: event.target.value, typed: null })}
                                className="w-full min-w-0 bg-transparent text-right font-sans text-base font-semibold outline-none placeholder:font-normal placeholder:text-muted/60"
                              />
                              <span className="text-sm text-muted">lbs</span>
                            </label>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Field label="Collected by" hint={`Logged for today, ${monthDay(day.date)}. The sap goes into storage.`}>
          <PersonPicker
            label="Collected by"
            people={collectors}
            value={collectedBy}
            onChange={setCollectedBy}
            currentUserId={user.id}
          />
        </Field>
        {saved ? null : (
          <Field label="Note (optional)">
            <textarea
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Sap looked clear."
              className={`${inputClass} resize-none`}
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}
