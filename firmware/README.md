# Board software (firmware)

Both boards are **Heltec WiFi LoRa 32 V3** (ESP32-S3 + SX1262 LoRa radio).

| Folder | Board | What it does |
|---|---|---|
| `maple_loadcell_node/` | Scale node, in the bucket | Reads the load cell through the HX711 and sends the weight over LoRa every 5 seconds |
| `maple_gateway/` | Gateway, in the house | Receives every node's packets and prints them as JSON lines over USB to the Raspberry Pi bridge (`bridge/`) |

Radio settings must match on both: 915.0 MHz, 125 kHz, SF9, CR 4/5, sync word 0x12, CRC on.

## The easy way: install from the website

Open the **Calibrate** page in Chrome or Edge on a computer, plug the board in by USB-C, pick Scale node or Gateway, and press Install. A scale node is then given its name (LC01, LC02, ...). The website installs the files in `web/public/firmware/`.

## Node names

Each scale node needs its own name. It is saved on the board, not in the code. Set it from the Calibrate page, or over USB serial (115200 baud) with `id LC02`. A board that was never named calls itself `LC-` plus the end of its chip id, for example `LC-0BF8`. Other serial commands: `tare`, `cal <kg>`, `scale <counts per kg>`, `info`.

## Changing the code

1. Install [arduino-cli](https://arduino.github.io/arduino-cli/), then:
   ```
   arduino-cli core install esp32:esp32
   arduino-cli lib install RadioLib U8g2
   ```
2. Edit the sketch, then rebuild the files the website installs:
   ```
   node scripts/build-firmware.mjs
   ```
3. Commit `firmware/` and `web/public/firmware/`, and deploy the web app.

To flash straight from the command line instead: `arduino-cli compile --upload -p COM5 --fqbn esp32:esp32:heltec_wifi_lora_32_V3 firmware/maple_loadcell_node` (find the port with `arduino-cli board list`).

Wiring of the load cell and HX711 is in `docs/` and in the deployment plan. The original firmware history lives in github.com/JassV9/maplebackend.
