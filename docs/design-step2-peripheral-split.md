# Step 2 design: split peripheral devices from the CPU program

Status: **approved** (recommendations A–C, D decided) · 2026-11-24 ·
2a (parts model) done

Step 1 (done) put two panes side by side: **Peripheral devices** and
**CPU program**. The Peripheral pane still shows the program's hardware nodes
(GPIO input, Input device, Output device …) wired to the CPU. Step 2 makes the
two parts really separate:

- **Peripheral devices** = the board design. You place *parts* (a DS18B20, an
  LED, a servo, a button) and wire each one to a CPU pin. Parts know their
  hardware: sensor type, resistor values, driver board, calibration.
- **CPU program** = the flow inside the chip. It never names a part. It only
  uses the CPU's own resources: **pin nodes** (`Read D4`, `Write D13`), plus
  logic, timers, radio, web, C/C++ and so on.

The two meet at the pins (**pin signals**, as agreed): a part on a pin gives
that pin a *signal*, and a pin node reads or writes that signal.

> **Rule: no peripheral devices on the CPU program side.** The program
> library has no part or device nodes (no Input device, Output device,
> Peripheral, sensor, motor or display nodes), the program canvas refuses them
> (adding, pasting, importing, custom nodes), and the server rejects a saved
> program that contains one. The program sees only pins and their signals; it
> never shows or names a part. Parts are added, configured and deleted only in
> the Peripheral pane.

```
Peripheral devices                         CPU program
┌───────────┐       ┌──────────┐
│ DS18B20   │──D4───┤ ESP32    │           [Read D4 · temperature °C]
└───────────┘       │          │                     │
┌───────────┐       │          │              [Map range 20–30 → 0–90]
│ Servo     │──D13──┤          │                     │
└───────────┘       └──────────┘           [Write D13 · angle °]
```

---

## 1. Parts (the Peripheral library)

Each part type declares: its label and icon, the **pins it needs** (with the
use each pin must support, as in `lib/boards.js` `checkPin`), its **hardware
settings**, and the **signals** it gives the program.

| Group | Part | Pins | Signal(s) to the program |
|---|---|---|---|
| Inputs | Button / switch | 1 digital in (pull-up / pull-down / none, active low/high) | `pressed` 0/1 |
| | Potentiometer / analog sensor | 1 ADC | `value` (raw, or scaled to a range) |
| | Voltage divider (voltmeter) | 1 ADC | `volts` V |
| Sensors | DS18B20 | 1 (1-Wire) | `temperature` °C/°F |
| | DHT22 / DHT11 | 1 | `temperature`, `humidity` % |
| | NTC thermistor, LM35, TMP36 | 1 ADC | `temperature` |
| | MPU-6050 | SDA + SCL (shared I2C bus) | `pitch`, `roll`, `ax ay az`, `gx gy gz`, `all` (JSON) |
| Outputs | LED | 1 digital out (or PWM) | `on` 0/1, or `brightness` 0–255 on a PWM pin |
| | Relay / buzzer | 1 digital out | `on` 0/1 |
| | Servo | 1 PWM | `angle` ° |
| | Stepper (STEP/DIR or ULN2003) | 2–4 out (+ENABLE) | `position` °, `turn by` °, `speed` |
| | I2C display (OLED / LCD) | SDA + SCL | `text` (row chosen in the program) |
| Built-in | Board LED, board screen, camera (ESP32-CAM) | fixed by the board | as above |

**Built-in parts** appear automatically when the board has them (fixed pins,
can't be deleted, can be hidden). This is where today's **Display** node
(the board's own screen) and the camera end up.

**Hardware settings stay on the part** (sensor model, NTC beta / R0 / series
resistor, divider R1/R2, ESP8266 A0 full scale, servo pulse range, stepper
driver and steps per turn, I2C address, button pull and active level).

**Program settings go on the pin node** (read interval or "on change",
decimals, unit °C/°F, which channel of a multi-value part, servo turn speed,
stepper acceleration).

## 2. Pin nodes (the CPU program library)

Two new node types replace every hardware node in the program library:

- **Read pin** (`pin-in`, source): choose a pin that has an *input* part on
  it. The node shows the signal: `Read D4 · temperature °C`. Settings: read
  every N ms or on change (digital parts), and the channel for multi-value
  parts (DHT: temperature / humidity, MPU-6050: pitch / roll …).
- **Write pin** (`pin-out`): choose a pin with an *output* part:
  `Write D13 · angle °`. Settings depend on the signal (e.g. servo speed,
  pulse width for a one-shot pulse, PWM vs on/off for an LED on a PWM pin).

The pin dropdown lists only pins that carry a matching signal, by the board's
pin name and the signal, never the part (`D4 · temperature °C`,
`D13 · angle °`). A pin node whose signal disappeared (part removed or moved)
shows a red error: *"D4 has no input signal: wire a part to it in Peripheral
devices"*.

**Every pin node needs a part** (recommended rule, see open question A).
Plain GPIO use still works, through the simple parts (Button, LED, Relay,
Potentiometer) that carry no extra driver.

Program-only nodes stay as they are: Inject, Pulse train, Radio in/out,
BLE in/out, Web in/out, Terminal, Threshold, Compare, Map range, Throttle,
Logic, Timer, Counter, Template, Link in/out, C/C++, Debug, PWA, Status.

## 3. Libraries split

The left-hand library follows the pane you're working in (the pane under the
mouse or last clicked):

- **Peripheral pane:** PART LIBRARY: Inputs, Sensors, Outputs (built-ins
  are already on the board).
- **Program pane:** NODE LIBRARY: Read pin / Write pin first, then the
  program groups (Input, Logic, Output, Code, Test).

Search (`/`) searches the visible library.

## 4. Editing in the Peripheral pane

- Click a part in the library to add it. It snaps to the next free suitable
  pin (an analog sensor goes to an ADC pin; on ESP8266 that's A0
  automatically, with the "connected to the chip's only analog input" text).
- **Change a pin**: drag the part's pin dot onto another CPU pin row, or
  choose it in the part's Properties. Unsuitable or taken pins are refused,
  with the reason (same rules as today's pin guide and clash checks).
- Drag parts freely. Positions are saved; the automatic layout is used until
  you move something (and with **Tidy** to re-arrange).
- Select a part to edit it in the **Node** tab of the right panel (as nodes
  are today), with the wiring help and pin guide.
- Delete removes the part. Pin nodes that used it turn red; they aren't
  deleted.
- Multi-chip projects: each chip has its own parts. The Peripheral pane shows
  the chip that's selected in the CHIPS bar.

## 5. How it runs: expand before compile (no new firmware code)

Just as custom nodes are expanded before anything runs (`lib/custom.js`
`expand()`), a new `lib/parts.js` `expand()` turns each **pin node + its
part** back into today's hardware node before analysis, firmware, simulation
and tests:

| Part + pin node | becomes today's |
|---|---|
| Button + Read (on change) | `gpio-watch` |
| Button + Read (interval) | `digital-read` |
| Potentiometer + Read | `analog-in` |
| DS18B20 / DHT / NTC / LM35 / TMP36 / Divider / MPU-6050 + Read | `input-device` (temp / volt / gyro) |
| LED, relay, buzzer + Write | `digital-write` (or `pwm-write`, or `pulse` for a one-shot) |
| Servo / stepper / I2C display + Write | `output-device` |
| Board screen + Write | `display` |

The node keeps the pin node's id, so MQTT topics, tests, the debug console and
live values on the canvas keep working unchanged. The firmware generators,
the PC simulator, emulation and the existing 339 tests are reused as they are.

**One reader per signal.** Two pin nodes reading the same part would build
two drivers for one sensor, so a part's signal can have one Read node; fan its
output out with wires (the Read node's menu offers this). Two Write nodes on
one output pin are already a clash today and stay an error.

## 6. Saved flow format

```jsonc
{
  "nodes": [ { "id": "n1", "type": "pin-in",  "config": { "pin": 4, "channel": "temperature", "interval": 2000 } },
             { "id": "n2", "type": "pin-out", "config": { "pin": 13, "speed": 30 } } ],
  "edges": [ … ],
  "parts": [ { "id": "p1", "type": "ds18b20", "name": "Air temperature", "chip": "c1",
               "pins": { "data": 4 }, "config": { }, "x": 40, "y": 60 },
             { "id": "p2", "type": "servo", "name": "Vent flap", "chip": "c1",
               "pins": { "signal": 13 }, "config": { "min": 500, "max": 2400 } } ]
}
```

The server validates parts like nodes: known type, pins valid for the chip's
board and not clashing, at most 32 parts per chip. It also enforces the rule
above: `nodes` may not contain a part or device type (old hardware node types
are only accepted by the converter in section 7, never stored).

## 7. Converting existing flows and examples

- **On open** (client and server), a flow with old hardware nodes is
  converted automatically: each `digital-read`, `gpio-watch`, `analog-in`,
  `digital-write`, `pwm-write`, `pulse`, `input-device`, `output-device`,
  `peripheral` and `display` node becomes **a part + a pin node** with the
  same id, position and settings. Nothing changes in what the board does.
- The first save stores the new format. A toast says so; the revision
  history (History) keeps the old version.
- A conversion test compiles every bundled example **before and after**
  conversion and checks the generated firmware is identical. This is the
  main safety net for this step.
- The bundled examples are converted by a script and saved in the new format
  (step 3 then splits them into the two example lists).

## 8. Work plan (after you approve this design)

1. **2a: parts model:** `lib/parts.js` (part types, pins, signals,
   validation), saved `flow.parts`, server checks, tests.
2. **2b: Peripheral pane editing:** part library, add / drag / re-pin /
   delete, Properties, built-in parts.
3. **2c: pin nodes + expand:** `pin-in` / `pin-out`, `expand()` before
   compile and simulate, library switching per pane.
4. **2d: conversion:** old flows and examples, "identical firmware" test,
   remove the old hardware nodes from the program library for good (old flows
   still open through the converter), and switch on the server check that
   refuses device nodes in a program.

Until 2d lands, Input device, Output device and Peripheral stay in the program
library, so nothing stops working while the parts are being built.

Each sub-step leaves the program working; I'll show you the result after 2b
and after 2c.

## Decisions

- **A. Pin nodes without a part:** not allowed. Plain GPIO uses a Button,
  LED, Relay or Potentiometer part.
- **B. One reader per signal:** one Read node per part signal; fan its
  output out with wires.
- **C. Built-in parts** (board LED, screen, camera): shown automatically
  when the board has them.
- **D. Old hardware nodes:** removed from the program side entirely (no
  Legacy group); old flows still open through the converter.

## Progress

- **2a, parts model: done.** `lib/parts.js`: 15 part types (Button,
  Potentiometer, Voltage divider, DS18B20, DHT22/11, NTC, LM35, TMP36,
  MPU-6050, LED, Relay, Buzzer, Servo, Stepper, I2C display) with pins,
  hardware settings (taken from today's device fields, so defaults and limits
  match) and signals; `flow.parts` checked on save (defaults, limits, no two
  parts on one pin except a shared I2C bus, per chip); part types sent to the
  IDE in `/api/catalog`; `test/parts.test.js`. Built-in parts come with 2b.
- **2b, Peripheral pane editing: done.** PARTS tab in the left column (it
  opens by itself when you work in the Peripheral pane); click a part to add
  it on a free suitable pin (its usual pin first, then pins without a catch,
  UART / boot / I2C pins last; I2C parts join the bus). Parts can be dragged
  (place saved, **Tidy** resets), selected, edited in Properties (name, pins
  with the board's suitable pins as buttons, hardware settings, the signals
  the program will get), deleted (Delete key or button) and undone. The CPU's
  pin rows follow the parts' heights, so wires on each side never cross (only
  a shared I2C bus between parts far apart can). Cards turn red for a pin
  taken by another part or not usable on the board. Built-in screen and
  camera show under ON THE BOARD in the CPU. The program's hardware nodes
  still show as dashed "program" cards until 2d. Not done: re-pinning by
  dragging a wire to another CPU row (use Properties); the board LED as a
  built-in part (boards don't record which pin it is yet).
- **2c, pin nodes + expand: done.** `pin-in` (Read pin) and `pin-out` (Write
  pin) in a PINS group at the top of the node library. Config: `pin`,
  `signal`, `kind` (the part type, kept in step by the IDE and the server)
  plus program settings (read interval or on change, unit, decimals,
  resolution, pulse width, servo speed, stepper speed, display line / text).
  `lib/parts.js expand()` runs after `custom.expand()` (flow.js
  `expandCustom`, so analysis, firmware, the simulator and the runtime all
  get it) and lowers each pin node + part to today's node with the same id,
  name and label; parts give their hardware settings, pins and active level
  (GPIO output and PWM out got an Active level setting for that). Errors: no
  part / signal on the pin, a second Read node of a signal, a second Write
  node of an output part. IDE: pin + signal chooser in Properties (board pin
  names, never the part), red mark on boxes without a signal, pin nodes
  follow their part when it is re-pinned, "+ Read node" / "+ Write node" on a
  part's signals, sim / emulation controls (PUSH, SWITCH, LEDs, sliders) as
  for the old nodes; `chipFlow()` sends only that chip's parts.
  `test/pinnodes.test.js` (identical firmware to the old nodes, errors,
  active LOW, stepper / MPU / display, multi-chip, PC simulation).
- **2d, conversion: done.** `lib/parts.js` `convert()` turns each hardware
  node (GPIO input, GPIO input (change), Analog sample, GPIO output, PWM out,
  Pulse, Input device temp / volt / gyro, Output device servo / stepper / I2C
  display) into a part + a Read pin / Write pin node with the same id, name,
  place and settings; nodes on one part share it (DHT temperature + humidity,
  the lines of one screen). The server converts when a flow is opened,
  imported (`/api/validate`) or saved (`lib/flow.js` `upgrade()` /
  `upgradeForSave()`, so hardware nodes are never stored); the IDE says so
  with a toast. A node whose pin another part already has becomes a red pin
  node instead of being dropped. All 19 bundled examples with hardware were
  converted in place; each builds the same firmware as before on ESP32,
  ESP8266 and ESP32-S3 (`test/convert.test.js` checks every node kind).
  The hardware nodes and Peripheral left the node library (they still run
  for expand()); Input device keeps two entries, ADC capture (scope) and
  Camera (ESP32-CAM), which have no part yet. Help examples open converted,
  and ⧉ Copy into my flow brings their parts along. A new session starts
  with an empty flow. Not converted yet: the Peripheral node (its inputs
  set parameters per message; old flows keep it), Display and Camera (board
  built-ins, step C). Known 2c limit: one MPU-6050 Read node per chip
  (the gyroscope driver refuses two on one address).
- **Step 3, two example lists: done.** The EXAMPLES tab has a switch,
  Peripheral devices | CPU program, and follows the pane you work in (as
  the library does). Peripheral devices: 8 board designs
  (`examples/parts/*.json`, parts only, served by `/api/part-examples`):
  thermostat, weather station, servo knob, night light, tilt alarm, battery
  monitor, stepper jog, traffic light. Clicking one adds its parts to the
  board on screen in one undo step, each on its pin when that pin is free
  and suits the board, else on a free one (a toast says which moved). The
  board tests are listed there too. CPU program: the example flows, which
  open as a new flow with the parts their pin nodes need.
  `test/partexamples.test.js` checks every design is valid and fits an
  ESP32 DevKit.
- **Also added: C/C++ templates.** A C/C++ node fills in a template from its
  wires (inputs as variables, `OUT = IN;` per output) and keeps it in step
  while untouched; a Template list in Properties and the code editor offers
  17 Arduino-style templates (math, signals, timing, MQTT and I2C through
  Radio in / out), also in the library as FUNCTIONS (C/C++)
  (`public/codetemplates.js`).
- **Also added: outputs written by name in C/C++ nodes.** Every node wired
  from a C/C++ node is a variable there; `LED = 1;` sends 1 to the LED node
  only (`send(x)` still sends to all). Works in both languages, PC input
  emulation and the PC simulation (`test/namedoutputs.test.js`). Pin nodes
  (2c) get this for free.
