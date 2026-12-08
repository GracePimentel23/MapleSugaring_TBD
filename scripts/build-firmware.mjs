// Rebuilds the board software the Calibrate page installs, and copies it into web/public/firmware/.
//   node scripts/build-firmware.mjs
// Needs arduino-cli with the esp32 core and the RadioLib + U8g2 libraries (see firmware/README.md).
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FQBN = "esp32:esp32:heltec_wifi_lora_32_V3";
const local = path.join(process.env.LOCALAPPDATA ?? "", "arduino-cli", "arduino-cli.exe");
const cli = process.env.ARDUINO_CLI ?? (existsSync(local) ? local : "arduino-cli");
const sketches = { node: "maple_loadcell_node", gateway: "maple_gateway" };

for (const [kind, sketch] of Object.entries(sketches)) {
  const out = path.join(tmpdir(), `maple-fw-${sketch}`);
  console.log(`building ${sketch}...`);
  execFileSync(cli, ["compile", "--fqbn", FQBN, "--output-dir", out, path.join(root, "firmware", sketch)], { stdio: "inherit" });
  const dest = path.join(root, "web", "public", "firmware", kind);
  mkdirSync(dest, { recursive: true });
  copyFileSync(path.join(out, `${sketch}.ino.bootloader.bin`), path.join(dest, "bootloader.bin"));
  copyFileSync(path.join(out, `${sketch}.ino.partitions.bin`), path.join(dest, "partitions.bin"));
  copyFileSync(path.join(out, `${sketch}.ino.bin`), path.join(dest, "app.bin"));
  // boot_app0.bin never changes; it is already in web/public/firmware/<kind>/.
}

const manifestPath = path.join(root, "web", "public", "firmware", "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.built = new Date().toISOString().slice(0, 10);
manifest.source = "firmware/ in this repo";
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log("done: web/public/firmware updated. Commit it and deploy the web app.");
