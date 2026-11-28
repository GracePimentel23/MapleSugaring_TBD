"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useStorage } from "@/components/data/StorageProvider";
import { ChevronRightIcon, CloseIcon, DropIcon, PlusIcon } from "@/components/icons";
import { useClubSettings } from "@/components/session/ClubSettingsProvider";
import { useSession } from "@/components/session/SessionProvider";
import { Button, Card, cx, DataTable, Field, InfoBox, inputClass, Modal, NumberBox, PageHeader, StatCard } from "@/components/ui/ui";
import { sapSeasonOf, type LiveDay } from "@/lib/live/day";
import type { EvaporatorEntry } from "@/lib/selectors/storage";
import { timeOfDay } from "@/components/live/LiveProvider";
import { monthDay } from "@/lib/time";

type Kind = EvaporatorEntry["kind"];

const round1 = (value: number) => Math.round(value * 10) / 10;
const parse = (value: string) => {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) && number > 0 ? round1(number) : null;
};

/** "Nov 14, 3:42 PM" */
function entryStamp(entry: EvaporatorEntry): string {
  return entry.fromWorker ? monthDay(entry.date) : `${monthDay(entry.date)}, ${timeOfDay(new Date(entry.at).toISOString())}`;
}

/** One stop on the way from bucket to bottle: a tinted tile with its amount. */
function FlowStop({
  label,
  value,
  note,
  tone,
  children,
}: {
  label: string;
  value: string;
  note: ReactNode;
  tone: { bg: string; text: string; strong: string };
  children?: ReactNode;
}) {
  return (
    <div className="flex-1 rounded-2xl p-5 md:p-6" style={{ background: tone.bg }}>
      <div className="font-sans text-base font-semibold" style={{ color: tone.text }}>
        {label}
      </div>
      <div className="mt-1 font-sans text-3xl leading-none font-bold tracking-tight md:text-4xl" style={{ color: tone.strong }}>
        {value}
      </div>
      <div className="mt-2 text-body font-medium" style={{ color: tone.text }}>
        {note}
      </div>
      {children}
    </div>
  );
}

function FlowArrow() {
  return (
    <div aria-hidden="true" className="flex items-center justify-center text-muted max-md:rotate-90">
      <ChevronRightIcon size={22} />
    </div>
  );
}

const tones = {
  storage: { bg: "#E7EFE0", text: "#2B5224", strong: "#1F3D1A" },
  evaporator: { bg: "#FBE3D0", text: "#7A3A12", strong: "#5A2A0C" },
  syrup: { bg: "#FAEBD7", text: "#6E4512", strong: "#3D250A" },
};

/**
 * Record sap going into the evaporator (taken from storage) or syrup coming out of it. Syrup out
 * also asks how much of the evaporator's sap it used, which starts as all of it.
 */
export function EvaporatorModal({ start, onClose }: { start: Kind; onClose: () => void }) {
  const { stats, addSapIn, addSyrupOut } = useStorage();
  const { weight } = useClubSettings();
  const [kind, setKind] = useState<Kind>(start);
  const [lbs, setLbs] = useState("");
  const [sapUsed, setSapUsed] = useState(stats.inEvaporatorLbs ? String(stats.inEvaporatorLbs) : "");
  const [brix, setBrix] = useState("");
  const [note, setNote] = useState("");

  const amount = parse(lbs);
  const used = parse(sapUsed);
  const grade = parse(brix);
  const tooMuch = kind === "sapIn" && amount !== null && amount > stats.inStorageLbs;
  const valid = kind === "sapIn" ? amount !== null : amount !== null && used !== null;

  function save() {
    if (!valid || amount === null) return;
    if (kind === "sapIn") addSapIn(amount, note.trim());
    else addSyrupOut({ lbs: amount, sapUsedLbs: used!, brix: grade ?? undefined, note: note.trim() });
    onClose();
  }

  return (
    <Modal
      title="Log Evaporator"
      width="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid}>
            {kind === "sapIn" ? "Add Sap" : "Save Syrup"}
          </Button>
        </>
      }
    >
      <div className="space-y-5 pb-2">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What happened">
          {(
            [
              ["sapIn", "Sap went in", `From storage · ${weight(stats.inStorageLbs)} there now`],
              ["syrupOut", "Syrup came out", `${weight(stats.inEvaporatorLbs)} of sap boiling`],
            ] as const
          ).map(([value, label, detail]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => {
                setKind(value);
                setLbs("");
              }}
              className={cx(
                "rounded-xl border px-4 py-3 text-left transition-colors",
                kind === value ? "border-accent bg-accent text-white" : "border-border bg-white hover:border-accent/40",
              )}
            >
              <span className="block font-sans text-body font-semibold">{label}</span>
              <span className={cx("block text-sm", kind === value ? "text-white/80" : "text-muted")}>{detail}</span>
            </button>
          ))}
        </div>

        {kind === "sapIn" ? (
          <div>
            <div className="grid grid-cols-2 gap-3">
              <NumberBox label="Sap into the evaporator" value={lbs} onChange={setLbs} unit="lbs" placeholder="0.0" />
              <InfoBox label="Left in storage" value={weight(round1(Math.max(stats.inStorageLbs - (amount ?? 0), 0)))} />
            </div>
            {stats.inStorageLbs > 0 ? (
              <button
                type="button"
                onClick={() => setLbs(String(stats.inStorageLbs))}
                className="mt-2 text-sm font-medium text-accent-mid hover:underline"
              >
                Use all of it ({weight(stats.inStorageLbs)})
              </button>
            ) : null}
            {tooMuch ? (
              <p className="mt-2 rounded-xl border border-attention-border bg-attention-bg px-4 py-2.5 text-sm">
                That is more than storage holds. Log the missing collections first, or check the amount.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <NumberBox label="Syrup out" value={lbs} onChange={setLbs} unit="lbs" placeholder="0.0" />
              <NumberBox label="Sap it used" value={sapUsed} onChange={setSapUsed} unit="lbs" placeholder="0.0" />
              <NumberBox label="Brix (optional)" value={brix} onChange={setBrix} unit="°" placeholder="66.5" />
            </div>
            <p className="text-sm text-muted">
              {amount && used
                ? `${(used / amount).toFixed(1)} : 1 sap to syrup. `
                : "Sap it used starts as everything in the evaporator. "}
              Grade A syrup is 66 to 68° Brix.
            </p>
          </div>
        )}

        <Field label="Note (optional)">
          <textarea
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={kind === "sapIn" ? "Second fill of the day" : "Color, taste, anything worth remembering"}
            className={`${inputClass} resize-none`}
          />
        </Field>
      </div>
    </Modal>
  );
}

/**
 * Data > Storage: unprocessed sap from every collection, what is on the evaporator, and the syrup it
 * has made, with the record of sap going in and syrup coming out.
 */
export default function Storage({ day }: { day: LiveDay }) {
  const { stats, remove } = useStorage();
  const { can } = useSession();
  const { weight } = useClubSettings();
  const [logging, setLogging] = useState<Kind | null>(null);
  const canLog = can("batches:manage");

  const season = sapSeasonOf(day.date);
  const collections = day.collections.filter((collection) => sapSeasonOf(collection.date) === season);
  const latest = collections.slice(0, 5);

  return (
    <div className="w-full px-4 pt-2 pb-10 md:px-6 lg:px-10">
      <PageHeader
        title="Storage"
        subtitle="Unprocessed sap from every collection, waiting for the evaporator."
        actions={
          canLog ? (
            <>
              <Button variant="outline" onClick={() => setLogging("sapIn")}>
                <PlusIcon size={16} />
                Sap In
              </Button>
              <Button onClick={() => setLogging("syrupOut")}>
                <DropIcon size={16} />
                Syrup Out
              </Button>
            </>
          ) : null
        }
      />

      <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-stretch">
        <FlowStop
          label="In storage"
          value={weight(stats.inStorageLbs)}
          tone={tones.storage}
          note={`Unprocessed sap from ${collections.length} collection${collections.length === 1 ? "" : "s"}`}
        />
        <FlowArrow />
        <FlowStop
          label="In the evaporator"
          value={weight(stats.inEvaporatorLbs)}
          tone={tones.evaporator}
          note={stats.inEvaporatorLbs > 0 ? "Boiling now" : "Empty. Add sap from storage to start a boil."}
        />
        <FlowArrow />
        <FlowStop
          label="Syrup produced"
          value={weight(stats.syrupLbs)}
          tone={tones.syrup}
          note={`${stats.boils} boil${stats.boils === 1 ? "" : "s"} this season`}
        />
      </div>

      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Sap collected" value={weight(stats.collectedLbs)} note="this season" />
        <StatCard label="Sap boiled" value={weight(stats.boiledSapLbs)} note="turned into syrup" />
        <StatCard
          label="Sap to syrup"
          value={stats.ratio ? `${stats.ratio.toFixed(1)} : 1` : "—"}
          note="Lower is better"
        />
        <StatCard
          label="Avg Brix"
          value={stats.avgBrix ? `${stats.avgBrix.toFixed(1)}°` : "—"}
          note="Grade A is 66 to 68°"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="md:px-7">
          <div className="mb-4">
            <h2 className="font-sans text-lg font-semibold">Evaporator Log</h2>
            <p className="text-sm text-muted">Sap that went in and syrup that came out, newest first.</p>
          </div>
          <DataTable
            empty="Nothing on the evaporator yet this season."
            columns={[
              { key: "when", label: "When" },
              { key: "what", label: "What" },
              { key: "amount", label: "Amount", align: "right" },
              { key: "detail", label: "Detail" },
              { key: "by", label: "By" },
              { key: "remove", label: "" },
            ]}
            rows={stats.entries.map((entry) => ({
              key: entry.id,
              cells: {
                when: <span className="whitespace-nowrap">{entryStamp(entry)}</span>,
                what: (
                  <span
                    className="inline-flex rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap"
                    style={
                      entry.kind === "sapIn"
                        ? { background: tones.evaporator.bg, color: tones.evaporator.text }
                        : { background: tones.syrup.bg, color: tones.syrup.text }
                    }
                  >
                    {entry.kind === "sapIn" ? "Sap in" : "Syrup out"}
                  </span>
                ),
                amount: <span className="font-sans font-semibold whitespace-nowrap">{weight(entry.lbs)}</span>,
                detail: (
                  <span className="block max-w-[260px] truncate text-muted">
                    {[
                      entry.kind === "syrupOut" && entry.sapUsedLbs
                        ? `${(entry.sapUsedLbs / entry.lbs).toFixed(1)} : 1 from ${weight(entry.sapUsedLbs)}`
                        : null,
                      entry.brix ? `${entry.brix}° Brix` : null,
                      entry.note,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </span>
                ),
                by: <span className="whitespace-nowrap">{entry.by}</span>,
                remove:
                  canLog && !entry.fromWorker ? (
                    <button
                      type="button"
                      onClick={() => remove(entry.id)}
                      aria-label={`Undo ${entry.kind === "sapIn" ? "sap in" : "syrup out"} from ${entryStamp(entry)}`}
                      title="Undo"
                      className="rounded-lg p-1 text-muted hover:bg-bg hover:text-text"
                    >
                      <CloseIcon size={16} />
                    </button>
                  ) : null,
              },
            }))}
          />
        </Card>

        <Card className="md:px-7">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="font-sans text-lg font-semibold">Latest Into Storage</h2>
              <p className="text-sm text-muted">Every logged collection goes into storage.</p>
            </div>
            <Link href="/data/collections" className="shrink-0 text-sm font-medium text-accent-mid hover:underline">
              All collections
            </Link>
          </div>
          {latest.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No collections yet this season.</p>
          ) : (
            <ul className="divide-y divide-border">
              {latest.map((collection) => (
                <li key={collection.id} className="flex items-center justify-between gap-4 py-3">
                  <span className="min-w-0">
                    <span className="block font-sans text-body font-semibold">
                      Collection #{String(collection.collectionNumber).padStart(2, "0")} · {monthDay(collection.date)}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {collection.entries.map((entry) => entry.bucketName).join(", ")}
                    </span>
                  </span>
                  <span className="shrink-0 font-sans text-body font-semibold">+{weight(collection.totalLbs)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {logging ? <EvaporatorModal start={logging} onClose={() => setLogging(null)} /> : null}
    </div>
  );
}
