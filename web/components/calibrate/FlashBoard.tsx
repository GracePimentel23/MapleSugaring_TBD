"use client";

import { useEffect, useState } from "react";
import { Button, Steps, cx, inputClass } from "@/components/ui/ui";

/**
 * Installs the scale node or gateway firmware on a Heltec WiFi LoRa 32 (V3) over USB, from the
 * browser (Web Serial + esptool-js, Chrome or Edge on a computer). The binaries are bundled in
 * public/firmware/ (see manifest.json there and firmware/README.md for rebuilding them).
 *
 * Only the bootloader, partition table, boot_app0 and app are written, so the board's saved settings
 * (its name, zero and on-board calibration, in the NVS partition) survive a re-flash. A scale node is
 * then named over the same cable with the node's serial command `id <name>`.
 */

type Kind = "node" | "gateway";
interface Manifest {
  flash: { mode: "dio"; freq: "80m"; size: "8MB" };
  built: string;
  kinds: Record<Kind, { label: string; files: { path: string; address: number }[] }>;
}
type Phase = "idle" | "connecting" | "flashing" | "naming" | "done" | "error";

/** USB-to-serial chips found on Heltec V3 boards (CP2102, CH9102) and the ESP32-S3's own USB. */
const USB_FILTERS = [{ usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x303a }];
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,15}$/;

/** The next free LCnn name, e.g. LC02 when LC01 exists. */
export function nextNodeName(codes: string[]): string {
  const used = codes.map((code) => /^LC(\d+)$/i.exec(code)?.[1]).filter(Boolean).map(Number);
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return `LC${String(next).padStart(2, "0")}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens the port as a plain serial line and sends `id <name>` until the node confirms it. */
async function nameNode(port: SerialPort, name: string, log: (line: string) => void): Promise<boolean> {
  await port.open({ baudRate: 115200 });
  // Both lines low: the board's auto-reset circuit leaves it running.
  await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => undefined);
  const reader = port.readable!.getReader();
  const writer = port.writable!.getWriter();
  const decoder = new TextDecoder();
  let buffer = "";
  let confirmed = false;
  let failed = false;
  const reading = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line) log(line);
          if (line.includes('"type":"id"')) {
            if (line.includes('"ok":true')) confirmed = true;
            else failed = true;
          }
        }
      }
    } catch {
      // The reader was cancelled below.
    }
  })();
  // The board takes about 4 seconds to start (self-test on its screen). Keep asking for up to 20 s.
  const started = Date.now();
  while (!confirmed && !failed && Date.now() - started < 20_000) {
    await writer.write(new TextEncoder().encode(`id ${name}\n`));
    await sleep(2000);
  }
  await reader.cancel().catch(() => undefined);
  await reading;
  reader.releaseLock();
  writer.releaseLock();
  await port.close().catch(() => undefined);
  return confirmed;
}

export default function FlashBoard({ nodeCodes }: { nodeCodes: string[] }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [kind, setKind] = useState<Kind>("node");
  const [name, setName] = useState(() => nextNodeName(nodeCodes));
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    // Checked after mount so the server and browser render the same HTML first.
    const timer = setTimeout(() => setSupported(typeof navigator !== "undefined" && "serial" in navigator), 0);
    return () => clearTimeout(timer);
  }, []);

  const nameTaken = kind === "node" && nodeCodes.some((code) => code.toLowerCase() === name.trim().toLowerCase());
  const nameOk = kind === "gateway" || NAME_PATTERN.test(name.trim());
  const working = phase === "connecting" || phase === "flashing" || phase === "naming";
  const addLog = (line: string) => setLog((current) => [...current.slice(-300), line]);

  async function install() {
    setLog([]);
    setProgress(0);
    setPhase("connecting");
    setStatus("Pick the board in the pop-up (it is usually called CP2102 or USB Serial), then press Connect.");
    let port: SerialPort;
    try {
      port = await navigator.serial.requestPort({ filters: USB_FILTERS });
    } catch {
      setPhase("idle");
      setStatus("No board was picked. Plug it in with a USB-C cable that carries data, then try again.");
      return;
    }

    try {
      const manifest = (await (await fetch("/firmware/manifest.json", { cache: "no-store" })).json()) as Manifest;
      const files = await Promise.all(
        manifest.kinds[kind].files.map(async (file) => {
          const response = await fetch(file.path, { cache: "no-store" });
          if (!response.ok) throw new Error(`could not download ${file.path}`);
          return { address: file.address, data: new Uint8Array(await response.arrayBuffer()) };
        }),
      );
      const total = files.reduce((sum, file) => sum + file.data.length, 0);

      setStatus("Talking to the board…");
      const { ESPLoader, Transport } = await import("esptool-js");
      const transport = new Transport(port, false);
      const loader = new ESPLoader({
        transport,
        baudrate: 460800,
        romBaudrate: 115200,
        terminal: {
          clean: () => undefined,
          writeLine: (data: string) => addLog(data),
          write: (data: string) => addLog(data),
        },
      });
      const chip = await loader.main();
      if (!/ESP32-S3/i.test(chip)) {
        await transport.disconnect();
        throw new Error(`this board is a ${chip}, not the Heltec LoRa 32 V3 (ESP32-S3)`);
      }

      setPhase("flashing");
      setStatus("Installing. Keep the cable plugged in; this takes about a minute.");
      await loader.writeFlash({
        fileArray: files,
        flashMode: manifest.flash.mode,
        flashFreq: manifest.flash.freq,
        flashSize: manifest.flash.size,
        eraseAll: false,
        compress: true,
        reportProgress: (fileIndex, written) => {
          const before = files.slice(0, fileIndex).reduce((sum, file) => sum + file.data.length, 0);
          setProgress(Math.min(100, Math.round(((before + written) / total) * 100)));
        },
      });
      setProgress(100);
      await loader.after("hard_reset");
      await transport.disconnect();

      if (kind === "node") {
        setPhase("naming");
        setStatus(`Restarting the board and naming it ${name.trim()}…`);
        const named = await nameNode(port, name.trim(), addLog);
        if (!named) {
          setPhase("error");
          setStatus(
            `The software is installed, but the board did not confirm its name. Unplug it, plug it back in and press Install again (it is quick the second time), or see "What happened" below.`,
          );
          return;
        }
      }
      setPhase("done");
      setStatus(
        kind === "node"
          ? `Done. ${name.trim()} is ready. Wire it to its load cell, turn it on near the gateway, and it shows up within a minute. Then add a station for it on the Stations page and calibrate it above.`
          : "Done. The gateway is ready. Plug it into the Raspberry Pi with the USB cable; the Pi's bridge sends its readings to the website.",
      );
    } catch (error) {
      setPhase("error");
      const text = (error as Error).message ?? String(error);
      setStatus(
        /Failed to connect|Timeout|timed out|No serial data/i.test(text)
          ? "The board did not answer. Hold the PRG button, tap RST, let go of PRG, then press Install again."
          : /open|busy|in use|access/i.test(text)
            ? "Another program is using the board (Arduino, a serial monitor, or another tab). Close it and try again."
            : `Something went wrong: ${text}.`,
      );
      addLog(`error: ${text}`);
      try {
        await port.close();
      } catch {
        // Already closed.
      }
    }
  }

  if (supported === false) {
    return (
      <p className="rounded-xl bg-attention-bg px-4 py-3 text-body">
        This browser cannot talk to USB boards. Open this page in <strong>Google Chrome</strong> or{" "}
        <strong>Microsoft Edge</strong> on a Windows, Mac or Linux computer (not a phone or iPad).
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Steps
        items={[
          "Plug the new board into this computer with a USB-C cable (some cables only charge; use one that carries data).",
          "Pick what the board is for, and give a scale node its name.",
          "Press Install and pick the board in the pop-up. Leave it plugged in until it says Done.",
        ]}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            ["node", "Scale node", "Goes in the bucket with the load cell and sends the weight."],
            ["gateway", "Gateway", "Stays in the house, plugged into the Raspberry Pi, and receives every scale."],
          ] as const
        ).map(([value, label, help]) => (
          <button
            key={value}
            type="button"
            onClick={() => setKind(value)}
            disabled={working}
            aria-pressed={kind === value}
            className={cx(
              "rounded-2xl border px-4 py-3 text-left transition-colors",
              kind === value ? "border-accent bg-accent-light" : "border-border bg-white hover:border-accent/40",
            )}
          >
            <span className="block font-sans text-body font-semibold">{label}</span>
            <span className="block text-sm text-muted">{help}</span>
          </button>
        ))}
      </div>

      {kind === "node" ? (
        <label className="block max-w-sm">
          <span className="mb-1.5 block text-sm text-muted">Name for this scale board</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={working}
            maxLength={15}
            className={inputClass}
          />
          <span className={cx("mt-1 block text-sm", nameOk && !nameTaken ? "text-muted" : "text-status-problem")}>
            {!nameOk
              ? "Use up to 15 letters, numbers, - or _ (no spaces)."
              : nameTaken
                ? "A board with this name already exists. Only reuse it if you are re-installing that same board."
                : "Shown on the board's screen and in the app. Each board needs its own name."}
          </span>
        </label>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={install} disabled={working || supported !== true || !nameOk}>
          {working ? "Installing…" : `Install ${kind === "node" ? "Scale Node" : "Gateway"} Software`}
        </Button>
        {phase === "flashing" || phase === "naming" || (phase === "done" && progress > 0) ? (
          <span className="flex min-w-[200px] flex-1 items-center gap-3">
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-bg">
              <span className="block h-full rounded-full bg-accent transition-all" style={{ width: `${progress}%` }} />
            </span>
            <span className="w-12 text-right text-sm tabular-nums text-muted">{progress}%</span>
          </span>
        ) : null}
      </div>

      {status ? (
        <p
          role="status"
          className={cx(
            "rounded-xl px-4 py-3 text-body",
            phase === "error" ? "bg-attention-bg" : phase === "done" ? "bg-accent-light text-accent" : "bg-bg",
          )}
        >
          {status}
        </p>
      ) : null}

      {log.length > 0 ? (
        <div>
          <button type="button" onClick={() => setShowLog((open) => !open)} className="text-sm font-medium text-accent-mid hover:underline">
            {showLog ? "Hide" : "Show"} what happened (for troubleshooting)
          </button>
          {showLog ? (
            <pre className="mt-2 max-h-64 overflow-auto rounded-xl bg-bg p-3 text-xs leading-relaxed whitespace-pre-wrap">
              {log.join("\n")}
            </pre>
          ) : null}
        </div>
      ) : null}

      <p className="text-sm text-muted">
        Re-installing keeps a board&apos;s name, zero and calibration. Works in Chrome or Edge on a computer.
      </p>
    </div>
  );
}
