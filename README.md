# Microflow
A local IDE for ESP8266 and ESP32 boards. It is not a Node-RED runtime: you design the program as a visual flow, the IDE compiles it to native Arduino C++, uploads it (USB or remotely), and helps you debug it over MQTT. Once development is done, the chip runs on its own, with no PC, editor or JavaScript on the board.

JavaScript runs the IDE, the MQTT tools and an optional PC simulator. SQLite stores flows, revisions, test cases and results, devices, build history and the project's remote-update key. A typical flow uses about 25 % of a NodeMCU's flash and 36 % of its RAM.

Version 2.1.0 · updated 22 December 2026 · © 2026 Maxtron USA, all rights reserved ([LICENSE](LICENSE)). What changed: [CHANGELOG.md](CHANGELOG.md). Since update 50.7 the green icon bar is gone: where this file says left rail, see **☰** (top left); Saved flows is **Open**.

## Build profiles

|                                                                           | Debug (IDE tools) | Release (standalone)                                                                                                        |
| ------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Flow logic, GPIO, timers, Radio in/out nodes                              | ✓                 | ✓                                                                                                                           |
| Telemetry, debug nodes over MQTT, inject from the IDE, USB status (`mf?`) | ✓                 | ✗ removed                                                                                                                   |
| Remote update (if enabled) and ping to confirm builds                     | ✓                 | ✓                                                                                                                           |
| WiFi                                                                      | always            | only if the flow has MQTT nodes or remote update is on; otherwise the radio is switched off and the chip runs fully offline |

Choose **Product** (or a bare board), **Build** and **Remote update** in the Device panel. The firmware header and the upload window show which profile a build uses. The build ID changes with the profile, so Devices can show what each board runs.

## Run

Requires Node.js 22 or later.

```powershell
npm install
npm start
```

Open <http://127.0.0.1:3500>. The server binds to loopback. Set `PORT` for a different port and `DB_PATH` to change the SQLite location (default `data/microflow.sqlite`). Existing databases are migrated automatically, and existing flows get their first revision.

## Accounts and login

Without any account Microflow works as before: one person on this PC, no login. Requests that arrive through a reverse proxy (a deployed server) are refused with HTTP 503 until the admin exists, so a server is never open by accident.

Create the admin before you deploy, either on this PC (click the round **MF** badge at the bottom of the left rail → *Create the admin*) or on the server:

```bash
npm run user -- add max --admin     # asks for the password twice
npm run user -- add bob             # a normal user
npm run user -- passwd bob          # new password, logs bob out everywhere
npm run user -- admin bob on|off
npm run user -- disable bob | enable bob
npm run user -- list
```

The first account is always an admin and receives the flows, deployments and settings made before accounts. Once an account exists, visitors log in (`/login.html`) or start without an account (a guest), who can design, simulate (in their own browser, `lib/simbundle.js`), compile and upload over their own USB but use nothing else on the server. There is no sign-up: the admin adds users in **badge → Users…** (add, set password, make admin, disable, delete — deleting a user deletes their flows).

- **Own flows.** Each user sees and saves only their own flows, tests, deployments and settings (Ask AI keys, broker settings).
- **Shared examples.** An admin clicks **Share** in Saved flows to show a flow to everyone. Others can open it read-only; **Save** makes their own copy and leaves the example unchanged.
- **Security.** Passwords are stored as salted scrypt hashes. The login cookie is HttpOnly and SameSite, and Secure behind HTTPS; the database keeps only a hash of the session token. Sessions last 14 days. Five wrong passwords lock that name (from that address) for a minute. Asked directly, the server answers only to `localhost`, `127.0.0.1` and the names in the environment variable `MICROFLOW_HOSTS` (comma separated), so a website cannot reach it through a name of its own; through a reverse proxy any name works (the proxy must add `X-Forwarded-For`, as Caddy does). Web pages in a flow run apart from the editor in the simulator (`/sim`): they reach the simulated board's API, not Microflow's, and have no `localStorage` or cookies there. C/C++ code cannot read the server's files: `#include`, `#embed`, assembly, `##` and compiler attributes are refused. Serve a deployed copy over HTTPS (e.g. Caddy), never plain HTTP.
- **Still shared by all users** of one server: the PC simulator, the console event stream, the serial port and USB devices, and the OTA keys. Accounts keep flows apart; they do not give each user a separate simulator.

## Build a flow

Draw the board on the left and the program is made as you go: each output (LED, motor, display, MQTT out …) lists in its Properties everything that can control it, to tick. What must stand between them comes by itself, such as a limit between a temperature and a relay, and the lists there add a timer, a counter, a blink or your own C/C++. One input and one output are connected at once. The former node library is under **PARTS → More boxes, by hand**. In the program, drag nodes to arrange them, and and drag from the dot of one box to another box to connect them (or click one dot, then the other). A button wired straight to an LED, relay or GPIO output is turned round by itself when it is a button to GND, so pressed = on. Select a node to edit its label and properties. Select a node or link and press **Delete selected** (or the Delete key) to remove it. Save to store the flow in SQLite.

**Clear and undo:** **Clear** (top right of the canvas) removes every node and connection on the open tab. **↶ Undo** (or **Ctrl+Z** on the canvas) takes back the last edit: nodes, parts and connections added, moved, changed or deleted, settings and code in Properties, flow tabs and chips. Typing in one field is one step. The last 100 steps (fewer in a very large project) are kept until another flow is opened. The flow's name and the Device panel (board, WiFi, port) are not part of it; inside a text field Ctrl+Z is the browser's own undo. There is no redo.

**Several nodes, copy and paste:** Ctrl+click (or Shift+click) adds a node to the selection or removes it, and dragging a box on empty canvas selects the nodes it touches (Ctrl/Shift + box adds to the selection). Dragging one selected node moves them all; Delete removes them all; a click on empty canvas clears the selection. **Ctrl+C** copies the selection, **Ctrl+X** cuts it, **Ctrl+V** pastes it 30 px below and right (or at the pointer, from the right-click menu), **Ctrl+D** duplicates it and **Ctrl+A** selects every node on the tab. Right-clicking the canvas or a node opens the same commands. Pasted nodes get new ids, onto the open tab, with the wires between them; a variable name already in use gets a new default (`SW1` → `SW3`), and pasted Logic inputs and C/C++ code that use it follow. Copied nodes also go on the system clipboard as JSON, so another Microflow window can paste them.

In **Saved flows** (rail ▤), select several flows to delete them together. Click a row or its checkbox, Shift-click to select a range, or press and drag across rows. Ctrl+A selects all, and **Delete selected** (or the Delete key) removes them after one confirmation. Their tests and history are deleted with them, in a single SQLite transaction.

**Flow tabs:** a flow can span several tabs along the top of the canvas. **+** at the end of the tabs adds a tab, double-clicking a tab renames it, and **×** on the open tab deletes it with its nodes. All tabs belong to the same flow: they are saved, compiled and uploaded together as one program for one board, and the 64-node limit counts all tabs. Nodes on different tabs connect through **Link out** and **Link in** nodes with the same link name; a link node shows which tab it connects to, and its properties have buttons to jump there. In Saved flows, **Add as tab** copies another saved flow into a new tab of the open flow.

**One project = one chip:** a project is the program of one board, the one in the Device panel; all its flow tabs run on it. The project remembers its board and Device ID. Limits: 64 nodes, 128 connections, 16 tabs.

**🧪 Test board** (bottom bar) tries one board or two (`public/pair.html`). It asks every USB port that the browser lets it use which program the board runs (its name, example number and fingerprint, `public/findboard.js`), opens that project by itself, connects, and shows the number in large letters: #76A on the left, #76B on the right. The browser asks once for each new board: **🔌 Choose a board**. A program that is not among the saved projects but came from an example opens as a new copy of it. **＋ Second board** adds or removes a side, the list on each side chooses another project, and **▶ Simulate** runs the same without a board. Each side is a window of its own with its own flow, serial connection, COM port, upload, terminal and **⟲ Reboot**; nothing is shared. The project remembers its partner, so ▶ Simulate and ▶ Start real then ask: both, or only this board. Boards talk through **Radio in / out** nodes (MQTT, ESP-NOW…). Simulated, they run on this PC on a **built-in MQTT** (no broker, no upload): a Radio out on one reaches the Radio in boxes of the other (+ and # wildcards, retained messages), and ESP-NOW broadcasts reach both; I2C stays within each board. Radio in boxes that no Radio out can reach are reported as warnings. The same project may run on both sides (two identical boards): Board B then gets a Device ID of its own. A project saved before with several chips opens as one project per chip, and the old one is kept.

**Inputs and outputs panel, and Serial I/O mode:** ↥ Upload & 🧪 Test and each window of 🧪 Test board show what the flow uses (`public/iopanel.js`): its Terminal commands and Radio messages (protocol, topic, content, last one received), its input pins as small buttons, sliders and fields, and its output pins as lamps and values, each with its GPIO number. On a board with a jumper pin (Freenove ESP32-S3 WROOM CAM: **GPIO 19 to GND**, next to each other on the header), a Debug build started with the jumper on runs in **Serial I/O mode**: the program and its communication (WiFi, MQTT, ESP-NOW…) are real, but no pin is read or driven; all of them go over the serial port to the panel, so nothing needs wiring (only the board's own RGB LED keeps lighting, so a test can be seen). Without the jumper the same program works its real pins. **No jumper needed: ☑ With Simulate** beside ↥ Upload (Debug builds, any ESP32, ESP8266 or other Arduino board) builds the program so that it always runs in this mode; upload without the tick for the finished program on its real pins. 🧪 Test board starts with it ticked, and says when a board was uploaded without it: only commands and messages can then be tested. The jumper is read once at the start: change it, then ⟲ Reboot. Leave the board's "USB" socket unused with the jumper on (GPIO 19 is its data line); upload and the terminal use the "UART" socket. The camera, the SD card and radio links keep their hardware (`lib/iomodefw.js`, `ioJumper` in `lib/boards.js`).

**🧪 Auto test:** Microflow tries a program by itself (`public/autotest.js`): every Terminal command, Radio message (with the other board, in both directions), button, analog input, output and timer of the flow gets a test, and the list tells ✓, ✗ with the reason, and what to look at (a topic nobody listens to). In ↥ Upload & 🧪 Test: **🧪 Test on this PC** simulates the flow (with its partner, if it has one), **🔌 Test the board** does the same on the connected chip. In 🧪 Test board, **🧪 Auto test** tests both as they run, simulated or real. On a board that works its real pins (no Serial I/O jumper), tests that would move a pin are left out.

Before a real board is tested, two checks: **the program** (every build says in its status which project it runs, the example it came from, e.g. #76A, and a fingerprint of the flow: `lib/progfw.js`; another program, another version, or two swapped boards stop the test with the reason; the inputs and outputs panel shows it too) and **the pins** (`lib/pincheckfw.js`, terminal command `pins`; Freenove ESP32-S3 WROOM CAM, Debug builds). With the Serial I/O jumper on, each pin of the flow and each free pin is pushed for 0.02–0.5 ms with the weakest drive: a pin that cannot leave LOW or HIGH is joined to GND or 3.3 V, and two that follow each other are joined. Without the jumper nothing is pushed; the outputs are only read back. Pins of the camera, the SD card and other working parts, and those that choose how the chip starts (unless the flow uses them), are not tried. It cannot see a broken wire or a missing solder joint.

**The ✦ AI assistant tests and repairs by itself:** after each change it makes, the flow is simulated and tested, also with the AI's own tests of what you asked for; what fails goes back to the AI, which repairs it and tests again (up to 4 rounds, ■ Stop ends it, Undo takes back each step). **🧪 Test & fix** does it for the flow on screen, **🔌 Test the board** uses the results of the real chip. The AI does not upload: a changed program reaches the board with ↥ Upload. For Claude Code and scripts: `node tools/mftest.js <flow.json or example name>` ([docs/dev-mode.md](docs/dev-mode.md)).

**📡 MQTT test** (🧪 Test board, real boards): tells whether each board has its WiFi and its broker, then each sends a message to the broker for itself and for the other board, and the page looks whether it arrives (8 s). The message only sets the value of a box that moves nothing, so no pin and no upload is needed. The line above each board shows the same all the time: MQTT ✓, or what is missing.

**Port list:** each board's pane has a drop-down of the USB ports this page may use, by COM number, example and Device ID; the terminal and the tests use the one chosen. A browser shows a new port to the page only after it was picked once in its own list (**＋ Another port…**), and does not tell its COM number: it is found by itself on the PC that runs Microflow, elsewhere it is typed once and remembered for that board.

**Every upload asks for its board** (USB of this computer): the connection in use is closed, then you either unplug the board and plug it in again (the page sees which one comes back and uploads to it), or choose it in the browser's list, which shows the COM numbers; the number is noted right there (numbers used before are buttons; one that differs from last time is asked about, as the browser itself never tells it). So the program never goes to the board that was only connected last. Cancel uploads nothing and gives the terminal its board back. (`public/uploadport.js`)

**🧪 Test all** (Test board, real boards): with the boards plugged in, tick the examples; the page uploads one after the other to the boards (With Simulate, without asking for the port again), waits until they answer, runs Auto test and shows one table. A failed program does not stop the rest; two failed uploads in a row do. (`public/testall.js`) A test only runs when the board's program is the one on screen.

**📡 WiFi and MQTT broker** (Test board, real boards): a program that uses MQTT is checked by itself: is a WiFi network set, and does the broker send a test message back? If not, a box says what is missing and puts it right: type the WiFi, **Start a broker on the Microflow PC** (built in, `lib/pcbroker.js`, port 1883, private network only and without a login; it starts again with Microflow, and Windows may ask once whether Node.js may use the network) or use the public broker. Auto test and Test all do not test an MQTT program without them. The network and the broker are built into the program, so upload again after a change.

**The free side**: a project for one board leaves the other side empty, with a box that offers any other project or example there, so that the two boards can be tried together. **✕** on a side takes it away again.

**✎ Edit · 🧪 Test · ◫ Both · ⧉ Own window** (top bar): the Test board beside the flow, in one page. Switching keeps the boards connected. In Both, drag the line between them (remembered; double click puts it back); ⧉ lifts the Test board into a window of its own for a second monitor, and ⧉ Put back returns it. Saving the project shows its new version on the test side; the board keeps its old program until ↥ Upload.

**Several Microflow tabs:** a USB port serves one page at a time. The tab you connect or upload in asks the others to let their boards go (they say so); only a tab that is uploading keeps its port. (`public/serial.js`)

**■ Stop an upload or compile:** the button shows beside ↥ Upload (and ✓ Compile) while it runs. Until the chip is being written it stops at once and the board keeps its program. While it is written, the first click asks and the second stops: the board then has no complete program until the next upload. Over MQTT or the LAN the board keeps its program either way. (`public/stopupload.js`, `lib/stopjob.js`)

Each save that changes the flow keeps a revision (the latest 50). **History** lists revisions; restoring one loads it onto the canvas until you save. Import/export uses portable JSON.

**Products: start from a complete circuit.** A product is a board with its parts already wired and a starter flow, e.g. **ESP8266 NodeMCU + 1-, 2-, 4- or 8-channel relay module** (#63–#66) and **Freenove ESP32-S3 WROOM CAM · 4 inputs, 4 outputs, camera** (#67: inputs GPIO 1/38/39/40, outputs GPIO 14/21/41/42, still pictures only on request: the page's 📷 button, `io snap` or `POST /api/snap`) (`examples/products/*.json`). They stand under **EXAMPLES → CPU program**, below the examples (Complete circuits), each with its board, its parts and **Wiring** (the connections, step by step, and safety notes); a click opens the product as a new flow on its board. The Device panel's **Board** lists the bare boards. The flow remembers its product as long as its board stays the product's. Products are kept in the SQLite database (`products` table): the ones in `examples/products/` are added on the first start (and stay deleted when an admin deletes one), and an **admin** (or this PC before any account) saves more from the PRODUCTS tab: **＋ Save this flow as a product** keeps the board on screen, its parts and the flow with a title, description, wiring steps (drafted from the parts' pins) and a safety note; **✎ Edit** changes the texts or replaces the circuit with the flow on screen, and **Delete** removes it (flows made from it stay). Everyone else, guests included, can only open products. The relay products switch the relays from the terminal (`relay1 on`, `relay1 off`, `relay2 on` …; `relay on` / `relay off` with one channel) and, up to 4 channels, from on-screen switches in ▶ Simulate. The relays are on D1, D2, D5 and D6, which stay quiet while the board starts (the 8-channel module uses D0 to D7 and its own 5 V supply; D8 stays free, as a relay input on it stops the board from booting), and the firmware keeps active LOW relays off from power-on.

**Open** (next to Save) keeps up to 5 flows in this browser under a name you choose. **Save in browser** stores the flow on screen; using an existing name replaces that file. **Open** puts a file back on the canvas as an unsaved flow, and ✕ deletes it. The files stay in this browser only: clearing its site data removes them. **Save** keeps flows in Microflow, and **Export** downloads a file.

| Group    | Node                | Behaviour                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pins     | Input pin            | Reads a signal of a part in **Peripheral devices** (the part wired to the pin decides what it gives). **Button / switch** or **GPIO input**: `0`/`1`, sent when the debounced level changes or every interval (**Send**); *At start-up* can also send the level once, so an Output pin follows the input from power-on. The part's Input mode: internal pull-up (button to GND, pressed = 0), internal pull-down (button to 3.3 V, pressed = 1; ESP32) or floating. **Potentiometer / analog sensor**: the ADC at an interval (ESP8266 A0 = GPIO 17, 0–1023; ESP32 ADC1 pins, 0–4095); **Resolution**: the board's own, or 8 (0–255), 10 (0–1023) or 12 bits (0–4095), and the simulator's slider follows it. **Sensors** (temperature, voltage, gyroscope): see [Sensors and motors](#sensors-and-motors). **I/O** can be *Simulated*: the value comes from the PC. |
|          | Output pin           | Writes a value to a part in **Peripheral devices**. **LED**, **Relay**, **Buzzer** or **GPIO output**: off for `0`/`false`/`off`/`no` (capitals do not matter), on for anything else (`1`, `on` …), or a one-shot pulse for each message (**Write**): active for the width, then back; sends `1` at the start and `0` at the end; can take the width from a numeric payload; retrigger restarts or is ignored; non-blocking. Signal **brightness**: PWM duty 0–255 (clamped). **Servo**, **stepper** and **I2C display**: see [Sensors and motors](#sensors-and-motors). **I/O** can be *Simulated*: the pin is not driven. |
| Input    | Inject              | Repeats at an interval. With interval 0 it fires only when triggered, in Debug builds: ▶, the serial port (`inject INJ2`, or `inject INJ2 hello` for another payload) or the MQTT topic `microflow/<device>/inject/<node id>`. A non-empty MQTT payload overrides the configured payload. A new Inject starts with payload `12345ABCDE` and interval 0.                                                                                                                                                                                            |
|          | Radio in            | Receives from other boards. **Protocol** in Properties: **MQTT** (subscribe; `+`/`#` wildcards), **ESP-NOW** (ESP32 boards nearby, no router; the topic filters messages), **I2C** (controller polls a peripheral's address / peripheral receives the controller's writes).                                                                                            |
|          | Terminal            | Like Inject, but typed: `<command> <data>` in any terminal (USB serial, the test terminal, the board page) sends `<data>` into the flow. Works on every board.                                                                                                                                                                                                         |
|          | Web in              | JSON posted to `http://<board IP>/api/<name>` enters the flow; the reply is the JSON of all Web out values. Needs WiFi.                                                                                                                                                                                                                                                |
|          | BLE in              | Receives values from BLE out nodes on the same link name on nearby ESP32 boards (no pairing). ESP32 only; simulated between two boards.                                                                                                                                                                                                                                |
|          | Pulse train         | Pulse generator: sends `1`, waits the ON time, sends `0`, waits the OFF time; repeats forever or N times, optionally after a start delay.                                                                                                                                                                                                                              |
|          | ADC capture (scope), Motion camera (on the PARTS tab) | Fast analog capture, and the image sensor of a camera board, at an interval. See [Sensors and motors](#sensors-and-motors). |
| Network  | Hotspot             | Starts a 2.4 GHz Wi-Fi access point on an ESP board. AP only creates a local network; AP + STA also joins the router SSID in the Device panel. It does not provide internet/NAT forwarding.                                                                                                                                                                                                  |
| Logic    | Threshold           | Passes numbers ≥ minimum.                                                                                                                                                                                                                                                                                                                                              |
|          | Compare             | `<`, `≤`, `>`, `≥` (numeric); `=`, `≠` (numeric if both sides are numbers, else text); `contains`.                                                                                                                                                                                                                                                                     |
|          | Map range           | Linear scale, e.g. ADC 0–1023 → 0–100 %, with decimals and optional clamping.                                                                                                                                                                                                                                                                                          |
|          | Throttle            | Drops messages arriving sooner than the minimum gap.                                                                                                                                                                                                                                                                                                                   |
|          | Template            | Replaces the payload; `{{payload}}` inserts the incoming value.                                                                                                                                                                                                                                                                                                        |
|          | Logic               | Gates (AND, OR, XOR, NAND, NOR, XNOR, NOT), flip-flops (SR latch, toggle, D) and timers (on-delay, off-delay, pulse) on on/off values. See [Logic node](#logic-node-gates-flip-flops-and-timers).                                                                                                                                                                      |
|          | Timer               | Started by a rising edge (off → on) that stays on for the trigger pulse width (default 1 ms): waits **T1** (default 0 s), sends `1`, keeps it for **T2** (default 1 s), sends `0`. Triggers while it runs are ignored, not queued. **Set** / **Reset** (Properties: choose which connected input is which, e.g. two Input pin boxes, listed with their GPIO pin; Set blank = any input that is not Reset), each triggered on a **rising** (off → on) or **falling** edge (on → off, e.g. a button to GND with a pull-up): a Reset edge whose new level stays for the trigger pulse width stops the timer and its output goes off (`0` during T2, nothing during T1); while Reset is on, Set is ignored. The box shows T1 / ON / done, and each trigger is reported in the console (on a board: USB serial, and the IDE with a debug build). |
|          | Link in / out       | A value sent into a Link out comes out of every Link in with the same link name, on any flow tab. Link out has no output; Link in has no input. They add no firmware code of their own.                                                                                                                                                                                |
| Code     | C/C++               | Your own C/C++ for calculations and decisions: inputs as typed variables, `send(x)` out, optional setup/loop; no hardware access. See [C/C++ node](#cc-node-your-own-code).                                                                                                                                                                                            |
| Output   | Radio out           | Sends to other boards: **MQTT** (publish, QoS 0, optionally retained), **ESP-NOW** (broadcast topic + payload, up to about 180 bytes), **I2C** (controller writes to an address / peripheral sets the reply to the controller's polls).                                                                                                                                |
|          | BLE out             | Broadcasts the payload (up to 20 bytes) over Bluetooth LE to boards with a BLE in node on the same link name. ESP32 only; simulated between two boards.                                                                                                                                                                                                                  |
|          | Web out             | Publishes the payload as a JSON variable at `GET http://<board IP>/api/<name>` (all values: `GET /api`). Needs WiFi.                                                                                                                                                                                                                                                   |
|          | *(servo view)*      | In the PC simulation (and with a real board over USB) a servo's box shows a small **robot arm** on a servo that turns to the angle at the servo's speed, with the angle and the pulse width (µs) it means; a continuous-rotation servo (input: speed) spins. Peripheral boxes driving a servo show it too.
|          | Debug               | Prints to serial and publishes to `microflow/<device>/debug/<node id>`.                                                                                                                                                                                                                                                                                                |
|          | Status              | An I2C display (16×2 / 20×4 LCD with a PCF8574 backpack, or an SSD1306 OLED) for the status of other nodes: tick **Show on the Status display** in any node's Properties and it gets a line, e.g. `GPIO 13 HIGH`. No wires; one per board. See [Status display](#status-display-the-state-of-any-node-on-an-i2c-lcd).                                                    |
| Test     | Function generator  | Test signal: every sample interval it sends offset + amplitude × a **sine**, **square** (with duty cycle), **triangle** or **sawtooth** wave (−1…1) at the chosen frequency (up to 50 Hz, at least two samples per period). Feed an Oscilloscope, an Output pin set to brightness (amplitude 127.5, offset 127.5 = 0–255), Threshold or C/C++. Runs on the board and in the PC simulation.
|          | Switch, Push button | On-screen controls for testing, with no pin or part. **Switch** sends `1` when switched on and `0` when switched off; **Push button** sends `1` while held and `0` when released. They work in the PC simulation, and on a board with a debug build. For a real button use **Input pin** with a Button / switch part: its box has **PUSH** and an **OFF / ON** switch while simulating or emulating. |
|          | Oscilloscope        | Plots incoming values over a time window (1–120 s) on the box; `on`/`true` = 1, `off`/`false` = 0. On a board it needs a debug build with telemetry.                                                                                                                                                                                                                   |
|          | Screen              | Shows the picture it receives on its box (Small / Medium / Large): a Camera node's output `{"image": …}`, a picture address (`http://…`, `/api/…`) or a `data:image/…` URL; click it for full size. **Simulation only**: works with ▶ Simulate and adds nothing to the firmware (a warning says so).                                                                   |

**Inject** and **Terminal** are on the **PARTS** tab too, under INPUTS beside GPIO input: they bring values in from outside the chip. A click adds the node to the CPU program and draws it in Peripheral devices on the CPU's **USB serial** row. Deleting one removes both. Adding a part wires those that are not connected yet, as it does with the other inputs.

**Serial port (UART)** (PARTS, under PORTS) is a terminal on two pins you choose, so the USB port stays free. A click adds the part and its Input pin node; set **RX** and **TX** in the part's Properties. Connect a USB-to-serial adapter (3.3 V; its TX to RX, its RX to TX, GND to GND) and type `say hello` in a serial terminal (115200 baud at first): `hello` goes into the flow and the port answers. Choose **Received text: Every line** for a GPS, a sensor module or another board; parts saved before this setting keep doing that. **+ Output pin** adds a node that sends text. It uses a hardware UART, never SoftwareSerial: ESP32 boards on any free pins. ESP8266 boards are not offered it, because their only UART that can receive is the USB port's. One per board.

**Tours and road trips** (☰ → 🚩, or ＋ New on the Control panel page; `/trips`) need phones only, no board. **Tour group**: the leader's phone (a QR code of its own, good once) sends its position; up to 100 people follow it on a map (OpenStreetMap) and talk with the leader (Hold to talk). They do not see or hear each other, and the leader sees where one of them is only when that person allows it. 📢 Announce: what the leader says becomes text (or is typed), stays on every phone until its person presses OK, and may carry the meeting place. 📷 Photos is an album; a person who follows sends to the whole group or to the leader only. **Road trip with friends**: one QR code for everybody (7 days, up to 20 phones). Each phone sees the others on a map (OpenStreetMap), with their route and pictures, sends voice messages (Hold to talk) and joins a live call. Position and "others may take a picture with this phone" are switched on by the person of that phone, and work only while its page is open and its screen on. The live call goes from phone to phone (WebRTC, `public/tripcall.js`); some mobile networks do not let two phones reach each other, then Hold to talk works through the server. A TURN server for those: `MICROFLOW_ICE='[{"urls":"turn:…","username":"…","credential":"…"}]'`. Pictures are in `data/trips/`, deleted with the trip (`lib/trips.js`).

**SD card** (PARTS, under PORTS) is a microSD (TF) card, FAT32, on ESP32 boards. Wire an SPI module to CS, SCK, MISO and MOSI, or choose **Wiring: SD_MMC** for a board's own slot (Freenove ESP32-S3 CAM: 39, 38, 40; on the Waveshare ESP32-S3-ETH the part starts on its TF slot, SPI 4–7): a new part on these boards gets the slot's pins. The card is mounted at start (the serial monitor says its size, or what to check). An **Output pin** box on it appends each value as a line to a file (default `/log.csv`, each line starting with the seconds since start): a data logger without code. **C/C++ nodes** read and write files with `fileRead(path)` (at most 16 KB), `fileWrite(path, text)`, `fileAppend(path, text)`, `fileReadLine(path, n)`, `fileLines(path)`, `fileExists`, `fileSize` (−1 when missing), `fileRemove`, `fileRename(from, to)`, `fileList("/")` and `sdReady()`; the **Files (SD card)** templates log values or all inputs, keep a log under a size limit, remember a value across restarts, count restarts, read settings from a JSON file, read a file line by line and list the card. Debug builds answer `sd`, `sd ls <folder>` and `sd cat <file>` in the test terminal. In ▶ Simulate the files are kept in memory (1 MB) for the run, and `sd` shows them. On an ESP32 or S3 the card has an SPI controller of its own, so a W5500 Ethernet module keeps its bus; the C3 / C6 share their one SPI controller.

The **Test** nodes are tools outside the chip, so they are on the **PARTS** tab, under TEST. A click adds one to the CPU program, where you wire it like any node.

**Analog and on/off signals:** analog values (an Input pin on a potentiometer or a sensor) cannot be wired straight into Logic or Timer: put a **C/C++** node between them to turn the value into on/off (**Threshold** under FUNCTIONS). In the other direction, Logic and Timer outputs (0/1) cannot go straight into analog outputs (an Output pin on brightness, a servo or a stepper): put a **Map range** between them (e.g. 0–1 → 0–255). The editor refuses such a wire with a message; one in an older or imported flow is drawn red and stops the build until you delete it.

Flows are acyclic (also through Link out / Link in), with up to 64 nodes, 128 connections and 16 tabs. Input nodes cannot receive connections.

**❓ Help example** (at the bottom of Node properties) shows a small example flow for the selected node on the canvas, in place of your flow, always on one screen: e.g. Timer shows a SET and a RESET Input pin, the Timer, an LED on GPIO 2 and Debug. A floating help window (drag it by its title bar, – folds it) says what the example does and what to try, and has buttons to run it: **▶ Simulate** (on this PC, nothing to upload), **▶ Start real** (on the board: upload the example first) and **■ Stop**. Select and change the example's boxes freely: it is never saved. **⧉ Copy into my flow** goes back to your flow with the example's boxes pasted onto your tab; **✕ Back to my flow** (or Esc in the window) brings your flow back exactly as it was (unsaved edits and tab included). While the example is shown, Save, Open, Saved flows, Import, History, Tests and Split wait.

The former **Examples** list in Saved flows is gone (the help examples replace it); copies of examples added earlier stay in your saved flows until you delete them there. The `examples/*.json` files remain in the project (used by the automated tests), and their flows can still be read below.

### Threshold, Compare and Logic: use C/C++

The **Threshold**, **Compare** and **Logic** nodes are no longer in the node library for microcontroller boards: a **C/C++** node does the same. FUNCTIONS (C/C++) in the library has ready-made ones: Threshold, Compare, AND / OR / XOR, SR latch, Toggle, On-delay, Off-delay and Pulse. Flows and examples that contain the three nodes keep working. For **Linux boards** (Luckfox), which cannot run C/C++ nodes, the library still offers them. ▶ Simulate runs these C/C++ nodes too (see [Simulation](#cc-node-your-own-code)).

### Logic node: gates, flip-flops and timers

One **Logic** node (LOGIC group) does the work of a PLC function block; choose its **Function**. Inputs are on for `1`, `true`, `on`, `yes` or any non-zero number, off for anything else. The output is `1` or `0`, and its variable type in C/C++ nodes is `bool`.

| Function                      | Output                                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| AND, OR, XOR, NAND, NOR, XNOR | Combines every connected input, each with its last state (inputs not heard yet count as off). XOR is 1 when an odd number are on. |
| NOT                           | The opposite of its input.                                                                                                        |
| SR latch                      | **Set** turns it on, **Reset** off; it holds in between. **Both on**: reset wins (or set wins).                                   |
| Toggle flip-flop (T)          | Each 0→1 of an input flips it.                                                                                                    |
| D flip-flop                   | On each 0→1 of **Clock**, it takes the state of **Data**.                                                                         |
| On-delay timer (TON)          | 1 once the input has been on for **Time** ms; 0 as soon as the input goes off.                                                    |
| Off-delay timer (TOF)         | 1 as soon as the input is on; 0 **Time** ms after it goes off (on again in between cancels that).                                 |
| Pulse timer (TP)              | Each 0→1 gives a 1 for **Time** ms; inputs during the pulse change nothing.                                                       |

Gates and flip-flops send when the output changes (**Send output**: or on every input); timers send when it changes. Set, Reset, Data and Clock are chosen from the connected inputs, by the variable names on their boxes (the board check reports one that is missing or not connected). The node knows which input sent each value, in the firmware as in the simulation, which run the same rules. Lesson **11 · Logic** shows a gate, a latch, a toggle and two timers, with tests.

### Counter: count, reset and three pulse outputs

The **Counter** node (LOGIC group) has two inputs and three outputs.

- **Count** input: each rising edge (off → on, e.g. a button press) adds 1. *Count on* can also be the falling edge or every message.
- **Reset** input: a value that is on sets the count back to 0; while Reset is on, counting stops. Choose which connected input is Count and which is Reset in Properties (as for the Timer); blank Count means any input that is not Reset.
- **Outputs 1, 2, 3**: the three numbered dots on the right of the box. Each output has its own preset (default 3, 5 and 10). When the count reaches it, that output sends a pulse: `1`, then `0` after the pulse width (default 500 ms).
- **After the highest preset**: keep counting (the outputs stay quiet), or start again at 0 so the pulses repeat.

The count shows on the box while simulating (and on USB serial on a board). To wire an output, click its numbered dot, then the input of the next box. The same behaviour runs in the PC simulation and on the board. ❓ Help example shows it with two buttons and three LEDs.

### Sensors and motors

Add the sensor, motor or display in **Peripheral devices**, with its pins and hardware settings, then use it in the program with its **Input pin** or **Output pin** node. These are not in the node library: select the part and click **+ Input pin** / **+ Output pin** beside a signal for another one (the first is added by itself). The node's Properties can change the pin and its signal. Flows saved with the former GPIO input, GPIO input (change), Analog sample, GPIO output, PWM out, Pulse, Input device and Output device nodes are converted to parts and pin nodes when opened.

**Input pin** reads a sensor every **Read every** ms and sends the reading (the last two rows are nodes of their own in the library, **ADC capture (scope)** and **Motion camera**):

| Device                      | What it sends                                                                                                                                       | Wiring and notes                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Temperature sensor          | Temperature in °C or °F. DHT22 / DHT11 have humidity as a second signal.                                                    | **DS18B20** (1-Wire, 4.7 kΩ pull-up), **DHT22 / DHT11** (10 kΩ pull-up), **NTC thermistor** (beta, R25 and series resistor), **LM35**, **TMP36** (analog).    |
| Voltmeter                   | Volts, averaged over N readings.                                                                                                                    | Analog pin; for more than 3.3 V a divider (R1 top, R2 bottom) and an optional calibration factor. ESP32 boards read calibrated millivolts.                    |
| Gyroscope / accelerometer   | MPU-6050: all values as JSON (`ax ay az` in g, `gx gy gz` in °/s, `pitch roll` in °) or one of them.                                                | I2C (SDA, SCL; address 0x68 or 0x69); ranges; zeroes the gyro at power-up. Shares the bus with Radio I2C as controller.                                       |
| Oscilloscope (fast capture) | A burst of samples at up to 20 000/s: `{"min","max","avg","vpp","hz"}` (frequency of a repeating signal) or all samples as a JSON array (up to 80). | Analog pin; raw ADC values. The board pauses while it captures (at most 250 ms).                                                                              |
| Image sensor (camera)       | Brightness (0–255) and/or motion (% of the picture changed since the last one).                                                                     | Camera boards: **Freenove ESP32-S3 WROOM CAM** or **Waveshare ESP32-S3-ETH** (choose it as the board); 160 × 120 grey pictures. The picture itself is not sent. |

**Output pin** drives a motor or a display:

- **Servo motor:** the input is an angle, a position (0–100 %), a pulse width (µs) or, for a continuous-rotation servo, a speed (−100…100 %). Set the angle range and the pulses at 0° and full range for your servo, a start angle, and optionally a turn speed (°/s). It sends the angle on when the servo has got there. ESP32 boards use the LEDC hardware (cores 2.x and 3.x, up to 6 servos), ESP8266 boards the core's Servo library.
- **Stepper motor:** a STEP / DIR driver (A4988, DRV8825, TMC2208…, with optional ENABLE) or a ULN2003 board with a 28BYJ-48. The input is an angle, a distance (mm, with the travel per revolution) or steps, either to move by or to go to, or a speed in RPM to run at. Moves accelerate to the top speed and slow down to stop on target; the node sends the position (in the input's unit) when a move is done. `stop` slows down and stops, `zero` makes the present position 0. **When stopped** can release the motor (ENABLE pin, or the ULN2003 coils off). At most 10 000 steps per second.
- **Displays** stand under PARTS → DISPLAYS, each kind by its own name: OLED 0.96″, 0.91″ and 1.3″ (SH1106), character LCD 16×2 and 20×4, and colour displays on SPI (ST7789, ST7735, ILI9341; `lib/tftfw.js`). In a display's Properties tick the values it shows: each gets a line of its own, with a text before and after it (`public/displays.js`).
- **E-paper** (`lib/epaperfw.js`): WeAct Studio's 2.9 and 2.13 inch modules with the SSD1680 chip, on SPI (SCK, MOSI, CS, D/C, RES, BUSY). The same boxes as the colour displays, with black or red ink. The picture is sent about a second after the last new text and at most once in the seconds set in Properties (180 or more for daily use); a refresh takes 15 to 27 s with red, about 4 s without. Example **#84**.
- **I2C display (OLED / LCD):** an SSD1306 OLED (128×64 / 128×32, 0x3C) or a 16×2 / 20×4 character LCD with a PCF8574 backpack (0x27). The part has the SDA / SCL pins and address; the Output pin has **Line**, **Text** with `{{payload}}`, text size (OLED) and clear line / screen. Several Output pin nodes can share one screen, each writing its own line; the I2C bus is shared with gyroscopes and Radio I2C (same SDA / SCL), and each device on it needs its own address. **Second I2C bus:** on the ESP32, ESP32-S2 and -S3, displays may also use a second SDA / SCL pair (the chip's second I2C controller, Wire1), so up to 4 OLEDs fit (0x3C and 0x3D on each bus). The second bus takes OLEDs only; gyroscopes, Radio I2C, the Status node and character LCDs stay on the first. The ESP32-C3 / C6 and ESP8266 have one bus. On those two-bus chips the **Common I2C pins** buttons move only the display being edited; elsewhere they move the whole bus. ▶ Simulate draws one virtual screen per display.

In the PC simulator the sensors give made-up readings (analog ones follow the virtual pin's slider) and the motors take as long as they would on the board, logging what they do in the console. DS18B20 and DHT sensors use Arduino libraries (OneWire, DallasTemperature, DHT sensor library), which Microflow installs with arduino-cli on the first compile; the other devices need none. The example **Devices · greenhouse** has a temperature-controlled vent flap, a battery voltmeter, a tilt sensor and a turntable, with a test.

### Status display: the state of any node on an I2C LCD

The **Status** node (OUTPUT group) is an I2C display that shows how other nodes stand, one line per node. It has no wires: select any node and tick **Show on the Status display** in its Properties (the note beside it says which line it gets, and the box shows a small ☰). The line changes when that node handles a new value and stays as it is until then, so the display always shows the latest state.

| Node                                         | Its line reads                     |
| -------------------------------------------- | ---------------------------------- |
| Input pin / Output pin on a level              | `GPIO 13 HIGH` / `GPIO 13 LOW`     |
| Output pin on brightness                      | `GPIO 5 PWM 128`                   |
| Output pin giving pulses                      | `GPIO 2 ON` / `GPIO 2 OFF`         |
| Logic, Timer, Pulse train                    | `TIMER1 ON` / `TIMER1 OFF`         |
| Counter                                      | `COUNT1 out2 ON`: the output that last sent |
| Anything else (sensors, Map range, C/C++…)   | variable name and value: `TEMP1 21.5` |

Before a node has handled a value its line shows `GPIO 13 -`. Lines are in the order of the nodes in the flow. With more ticked nodes than the display has lines, it pages through them (**Next page every**, default 3 s). The board redraws only the lines that changed, at most 10 times a second.

Choose the **Display** (LCD 16×2 or 20×4 with a PCF8574 backpack, OLED 128×64 or 128×32), the **SDA / SCL** pins and the **I2C address** (usual: LCD 0x27, sometimes 0x3F; OLED 0x3C). Wiring: VCC to 3.3 V (or 5 V for most LCD backpacks), GND, SDA and SCL. The libraries (LiquidCrystal I2C, or Adafruit SSD1306 + GFX) are installed on the first build. A board has one Status node. It shares the I2C bus with other I2C displays and gyroscopes (same SDA / SCL), but needs an address of its own. While simulating (or emulating with the real board over USB), the Status box draws the display as the board shows it. **❓ Help example** shows a switch and an LED on one LCD.

**A saved copy of an example that was improved since:** opening the copy (or F5) says so and lists the boxes it lacks; **Open the new version** opens it as a new copy, **Keep this one** does not ask again. The board needs an upload after it.

### What next? (right-click a box)

Right-click a box in the program, or click its **＋**: a list says what can be done with the value it sends. Choose a line and fill in the sentence, such as *When it is [more than] [30] → send 1 (on), otherwise 0 (off)*, and its box stands behind the first one, wired. The list then asks on for the new box, until **✓ Done**. Only what suits the value is offered: a number can be compared, scaled or averaged, on / off can be timed or counted, a text can be checked for a word (`public/nextstep.js`; a new sentence is one entry in `STEPS`). **Together with another button** puts two inputs into one Logic box (and, or, exactly one). The **RGB LED** sentences (*RGB LED [green] when it is [open], otherwise [off]*) make a branch of their own that ends in the board's RGB LED (Freenove: GPIO 48); what the box already sends to Debug or MQTT stays. A knob or a sensor asks at once how often it sends (**Send a value every … seconds**), and a knob also as what it is read (**Read it as** 0 to 255, 0 to 1023 or 0 to 4095; 0 to 255 is what a lamp's brightness takes): when it is added, in its Properties and on top of this list; no box is needed for it. **Send it to** wires it to an output on the board. **MQTT out and MQTT in** have no wire between them: they meet when both use the same topic. Right-click either one and choose the other (*Receive what this one sends* / *Let this one receive it*): the one that listens gets the topic of the one that sends. Copy and delete are folded under the list.

**Deleting:** delete an input, and the boxes behind it that get nothing any more go with it, up to one that still gets a value from elsewhere. Parts on the board, code you wrote yourself and the boxes of a tick on the CPU (**MQTT in** and **MQTT out** …) stay: those go when you untick it, or when you delete one of them: Microflow asks, then deletes the set and unticks it. Unticking takes along what stood behind those boxes. Delete a part's box, and the part leaves the board. Delete a step in the middle, and the wire goes on without it. Undo (Ctrl+Z) brings all back.

In **🧪 Test board** an **Inject** (a value that has no part yet, such as Temperature in Lesson 7) has a field under **Inputs**: type a number and press Enter, in Simulate or on the real board. Under **Outputs**, Debug and Terminal out show what came of it. A Radio in (MQTT in, such as Receive in Lesson 7) has the same field: **Send by MQTT** sends what you type as a real message to its topic (before a lamp or relay also **On** and **Off**); ▶ on the box puts it straight in, without a broker. Without a board (or with one that does not answer) the first value typed, or ▶, starts the simulation on this PC by itself; the line on top says so. For **MQTT** the way of each message stands on top of the panel, step by step: the board has the value, it is sent (with the topic), it came back and where it goes on, or why not (nobody listens to that topic, no WiFi, no broker). A **Threshold** or **Compare** that does not let a value through says it on its box and at the outputs behind it (`✋ 22 stops here: not ≥ 30`), so that nothing happening is not taken for a fault. An output that moves only on the screen says so in red beside it: the board still has another version, or **With Simulate** leaves that pin alone (the board's own LEDs light all the same).

### Before compiling

**✓ Compile** and **↥ Upload** first look whether the program has what it needs (`public/beforebuild.js`): a WiFi network, an MQTT broker that you have chosen yourself once and that answers, and something wired to every output. What is missing is asked in one window, with the field to fill in. A program that needs no network is not asked for one.

### Camera node: still pictures as PNG files (Freenove ESP32-S3 WROOM CAM)

**Camera** (HARDWARE group) takes a picture on each rising edge (off → on) of its **trigger**, the small dot on its left: a push button, a switch, a Logic or a Timer node. With nothing wired there it takes pictures **by itself**, at the time set in its Properties (a new Camera: every 250 ms, VGA, Colour JPEG; 0 = never). The dot on its **right** sends where the picture is, for a Web out, a Screen or Debug. With **Web page** ticked on the CPU, the two are joined and the page (as long as you have not changed it) shows the newest picture (`public/camerapage.js`). It works on the **Freenove ESP32-S3 WROOM CAM** and the **Waveshare ESP32-S3-ETH** (with its camera) boards (greyed out in the palette for other boards).

- **Properties:** the **Image sensor** fitted (OV2640, OV3660 or OV5640: the board reports on USB serial if another one answers), **Resolution** (**Auto**, or QVGA 320 × 240 … QSXGA 2560 × 1920), **Colour** (24-bit RGB) or grey (8-bit, a third of the size), brightness, contrast and saturation (−2 … 2), white balance, mirror and flip.
- **On the board:** the latest picture stays in the PSRAM and is served as a PNG file at `http://<board IP>/camera/<node id>.png`. The PNG is made while it is sent, so it needs no memory beyond the picture; sending a large one takes a few seconds, during which the flow waits. The node sends `{"image": "<that address>", "width": …, "height": …, "shot": n}`.
- **On the PC:** with a debug build (or ▶ Simulate, which makes a test picture), Microflow fetches each picture and saves it as a PNG file in the `captures` folder of the Microflow folder (a camera that runs by itself: the first one, and one every 2 s while its 🖼 window is open). **🖼** on the node opens the latest picture in a floating window that stays on top of other windows and can be dragged to any monitor (Chrome and Edge; other browsers open a small pop-up window). It shows each new picture as it comes, with **Save PNG** and **Full size**.
- **Auto resolution** (the default): at power-up the board measures its free PSRAM and asks the sensor which one it is, then takes the largest picture both allow; if a size does not start, or later gives no picture, it steps down to the next one. It reports its choice on USB serial and, with a debug build, in the IDE with the first picture, e.g. `auto: UXGA 1600 x 1200 colour · module N16R8 · PSRAM 8.0 MB (7.7 MB free) · sensor 0x26`. The N16R8 and N8R8 versions of the board both have 8 MB PSRAM (the first number is flash, which does not hold pictures), so both take the same pictures:

  | Sensor | Colour (2 bytes per pixel) | Grey (1 byte per pixel)    |
  | ------ | -------------------------- | -------------------------- |
  | OV2640 | UXGA 1600 × 1200 (3.7 MB)  | UXGA 1600 × 1200           |
  | OV3660 | QXGA 2048 × 1536 (6.0 MB)  | QXGA 2048 × 1536           |
  | OV5640 | QXGA 2048 × 1536 (6.0 MB)  | QSXGA 2560 × 1920 (4.7 MB) |

  A fixed resolution larger than the sensor takes, or a QSXGA colour picture (9.4 MB), is reported as an error before compiling. Large pictures make large PNG files (UXGA colour about 5.5 MB) that take several seconds to send over Wi-Fi; choose a smaller resolution or Grey when speed matters more than detail.

- **Live video for focusing:** open `http://<board IP>/camera/live` in a browser (or **Live video (focus)** in the 🖼 window). It plays low-resolution video (property **Live video page**: QVGA, VGA or SVGA; **Off** removes it) with a **sharpness** number: turn the lens slowly until the number is highest, pointing the camera at something with fine detail such as printed text. While the video plays the board's flow pauses; it stops when the page is closed or after 5 minutes, and the camera goes back to still pictures (the last picture is dropped).
- **Over MQTT:** with **MQTT** ticked on the CPU, a new Camera is joined to **MQTT out**, which sends the picture itself (JPEG, in parts of 4 kB as `cameraPublish()` does; the control panel's Camera picture shows it), at most one every 2 s, to `microflow/{{device}}/picture`. Under Advanced it can send only the picture's address, or more often. A display on a second board cannot draw such a picture yet.
- **When it takes a picture:** when its trigger changes from off to on; with nothing wired to the trigger, by itself every so many ms if that is set. A second on (`1`) without an off (`0`) in between does nothing; the board then says so on USB serial. In a debug build, the terminal command `camera` takes a picture straight away. Serial commands sent without Enter (a terminal's "Send as text") run after 0.3 s.
- One Camera node per flow, and not together with a Motion camera node (one camera).

### Peripheral node: a device that acts when triggered

**Peripheral** (no longer in the node library; flows that contain it keep working) drives a common Arduino peripheral, chosen in **Peripheral**: a **servo motor**, a **stepper motor** (STEP / DIR driver or ULN2003 + 28BYJ-48) or an **MPU-6050 gyroscope / accelerometer**. Each time its **Trigger input** rises (off → on: a push button, a switch, a Logic or Timer node), it does one operation:

| Peripheral | Parameters (default)                     | On each trigger                                             | Sends                                   |
| ---------- | ---------------------------------------- | ----------------------------------------------------------- | --------------------------------------- |
| Servo      | Angle (90°), Speed (60 °/s; 0 = at once) | turns to the angle at the speed                             | the angle, once there                   |
| Stepper    | Turn by (90°, + / −), Speed (30 RPM)     | turns by the angle at the speed (with the acceleration set) | its position (°), when the turn is done |
| Gyroscope  | Readings to average (1)                  | takes a reading (the average of the readings)               | the reading (all as JSON, or one value) |

Each parameter is its default value, or comes from a connected input chosen by its variable name (**Angle: from**, …), so an analog input can set it: e.g. a knob read by an Input pin through **Map range** (0–4095 → 0–180°) as the servo's angle. The latest value received is kept until the next trigger. The trigger must be on / off: an analog trigger is refused (put a Threshold or Compare before it). In the firmware the parameters are a **C union**, one struct per kind, which you can see in **Preview firmware**:

```cpp
union MfPeripheralParams { MfServoParams servo; MfStepperParams stepper; MfGyroParams gyro; };
struct MfPeripheral { MfPeripheralKind kind; MfPeripheralParams p; bool level; };
MfPeripheral mfPeriph4;   // this node: mfPeriph4.p.servo.angle, mfPeriph4.p.servo.speed
```

The drivers, pins, I2C bus and checks are the same as those of the parts in Peripheral devices. The example **Servo with a knob** does it with an Output pin: a servo follows a potentiometer, with a test.

### C/C++ node: your own code

The **C/C++** node (CODE group) runs C/C++ you write, inside the flow, for what the other nodes cannot express: calculations, decisions, counting, formatting. To keep programs simple, **it does not touch hardware**: pins, analog, PWM, Serial, WiFi and the radios belong to the other nodes (Input pin, Output pin, Debug, Radio in/out, …), whose values you wire in and out. Special functions for more will be added later. Its Properties have five code boxes (**Open code editor** shows them in a large window):

| Box                     | Runs                                 | Notes                                                                                   |
| ----------------------- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| Variables and functions | -                                    | Declarations shared by the sections below, e.g. `int count = 0;` or a helper function.  |
| setup()                 | once at boot                         | Start values, e.g. `count = 0;`.                                                        |
| onChange()              | when an input sends a new value      | As onMessage(), but the same value again from the same input does not run it. Use one of the two. |
| onMessage()             | for every value arriving on the wire | The payload is the String `value` (`value.toInt()`, `value.toFloat()`, `value == "1"`). |
| loop()                  | repeatedly, between the other nodes  | Lets the node act by itself: `if (every(1000)) send(++count);`.                         |
| On error                | after `error("text")`, or a silent input | `errorText` says what is wrong; report it with `message(…)`. See below.               |

The code pop-up shows them as one page: a new node starts with `Json json;` defined at the top (in `loop()`, start each message with `json = Json();`, because `add()` only adds), then `loop()` always, `setup()`, `onChange()` or `onMessage()`, and `onError()` when they have code. Type `void setup() { … }` to add one. Lines are numbered, as in the messages of the syntax check and the compiler.

**Errors and reports.** `message("text")` prints a line to the terminal (USB serial; a Debug build with telemetry also sends it to the console over MQTT). `error("TooHot")` anywhere in the code runs `onError()`. It also runs by itself when a wired input is silent, if the variables say how long that may be:

```cpp
unsigned long signalTimeout = 5000;   // ms; 0 = off

void onChange()
{
  if (ADC34 > 4000) error("TooHigh");
  else LED = 1;
}
void onError()
{
  message(errorText + " " + from);    // "NoSignalDetected ADC34" or "TooHigh ADC34"
  LED = 0;
}
```

A silent input is reported once (`errorText` is `"NoSignalDetected"`, `from` names it), and again only after it has sent something and stopped. Without `signalTimeout` silence is not watched. Inputs that send only on a change (a button) are silent normally: watch inputs that send regularly. `error()` inside `onError()` does nothing. Template: **Signal lost** under FUNCTIONS.

**Problems of the board** run `onError()` too, in every C/C++ node that has code in it, with an empty `from`:

| `errorText`           | When                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| `WiFiLost`            | no WiFi (or Ethernet) for 15 s, also at the start; in flows that use the network (MQTT, Web, Local MQTT, Hotspot) |
| `MqttLost`            | the network is there, but no MQTT broker for 15 s; in flows with MQTT nodes. Also in ▶ Simulate with a broker     |
| `LowMemory`           | less than 20 kB free (ESP8266: 6 kB)                                            |
| `RestartedAfterCrash` | once after a start caused by a crash or a watchdog (ESP32 and ESP8266)                                 |

Each is reported once, and again only after it was well in between. To react to one of them only: `if (errorText == "MqttLost") LED = 0;`. A crash itself cannot be caught: check an index or a divisor before using it. One very long text (a `Json` that is never emptied) can fail before the memory counts as low.

**FUNCTIONS (C/C++)** in the node library are C/C++ nodes with their code filled in (A − B, Threshold, Moving average, …). The code uses the names of the nodes you wire in and out and follows the wires until you edit it; text inputs are converted to numbers. One that needs two inputs takes `0` for the second until it is wired.

**Inputs are variables.** Every node shows a variable name at the start of the line under its label: a unique default such as `BTN4` (an Input pin on a button on GPIO 4), `ADC34`, `SW1` or `INJ2`. Click it on the box, or edit **Variable name** in Properties, to rename it (letters, digits and `_`, starting with a letter; C++ words such as `int` or `millis` are refused). A default name follows the pin when you change it; a name you chose stays. In a C/C++ node, each node wired into it is a **typed** variable of that name holding its latest value, and `from` names the input that just sent `value`. So one C/C++ node can combine several inputs:

```cpp
// On message, with Switch SW_A and Switch SW_B wired into this node
send(SW_A && SW_B ? 1 : 0);   // a two-input AND gate: SW_A and SW_B are bool
```

The type comes from the node the value comes from; **Output type** in that node's Properties changes it:

| Input node                                                               | Variable type                                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Switch, Push button, Input pin on a level, Pulse train                    | `bool` (`false` until it sends)                                                 |
| Input pin on a potentiometer                                              | `int`                                                                           |
| Map range, Threshold                                                     | `double`                                                                        |
| Inject                                                                   | from its payload: `5` → `int`, `2.5` → `double`, `true` → `bool`, else `String` |
| Radio in, Web in, BLE in, Terminal, Template, C/C++                      | `String` (`""` until it sends)                                                  |
| Compare, Throttle, Link in, outputs                                      | the type of their input (`String` if their inputs differ)                       |

Text arrives as `String` rather than a character array: `TEXT == "on"` then compares the text (with a `char[]` it would compare addresses). Conversions use `asBool()`, `asInt()` and `asDouble()`, which you can call yourself too. The node's Properties (and the code editor) list its inputs with their types, e.g. `bool DOOR, int ADC34`. Inputs that only report changes (Input pin sending on change, Switch) keep their start value until their first change, so the AND gate example remembers each button from its own messages using `from`.

**Input and output types.** Every node has an input variable (unless it only sends, like a Switch) and an output variable (unless it only receives), each with a type: `bool` (on / off, sent as `1` / `0`), `int`, `float` (a decimal number; `double` in C++) or `String`. The types are shown inside the node box under its variable name: `float → int` (input → output), or `out bool` / `in String` for nodes with only one side; a type you chose is bold blue. In Properties, **Input type** and **Output type** are **auto** at first: the node's own type, nothing converted, so flows behave as before. Choosing a type converts every value the node receives (Input type) or sends (Output type), on the board and in the PC simulator alike:

| To       | Rule                                                                                        |
| -------- | ------------------------------------------------------------------------------------------- |
| `bool`   | `1` when the value is a number other than 0 or the text `true` / `on` / `yes`, else `0`     |
| `int`    | the number with its decimals cut off (`12.75` → `12`); text that is not a number → `0`      |
| `float`  | the number with up to 6 decimal places (`12.400` → `12.4`); text that is not a number → `0` |
| `String` | the value unchanged                                                                         |

A wire where a chosen type changes the value shows the conversion on the wire (e.g. `float→int`); conversions that lose something (to `bool`, `float` → `int`, text → number) are drawn in amber and listed as warnings in the node's Properties and before upload. Example: an Output pin on an on / off signal always takes `bool` (its Input type), so `0.7` from a Map range switches it on.

**JSON payloads.** Payloads are text, so JSON passes through every node unchanged. In a C/C++ node, helper functions read it, with no library to install:

| Function                                | Gives                                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jsonNumber(value, "sensor.temp")`      | The number (a quoted number works too); `0` if missing, or `jsonNumber(value, "x", -1)` for another fallback.                                                             |
| `jsonText(value, "name")`               | The text of a string (escapes decoded), or any other value as written, e.g. `[1,2]`; `""` if missing.                                                                     |
| `jsonBool(value, "on")`                 | `true` for `true`, a non-zero number, `"true"`, `"on"`, `"yes"`.                                                                                                          |
| `jsonHas(value, "list[2]")`             | Whether the field exists.                                                                                                                                                 |
| `Json().add("temp", t).add("ok", true)` | Builds `{"temp":21.5,"ok":true}`; `send()` it directly. `add(key, x, 1)` rounds to 1 decimal place, `add(key, Json()…)` nests, `add(key, list)` adds an array (`int list[] = {1, 2};` → `[1,2]`; also `float`, `bool`, `String` and `Json` arrays), `addJson(key, "[1,2]")` inserts JSON text. |

Paths use dots and indexes: `"a"`, `"a.b"`, `"list[0]"` or `"list.0"`; `""` is the whole value. Malformed JSON simply counts as missing. Example **C/C++ JSON** (file `arduino-json`) turns `{"temp": 21.5, "room": "lab"}` into `{"room":"lab","celsius":21.5,"fahrenheit":70.7,"hot":false}`.

`send(x)` passes `x` to the connected nodes: text, a whole number, or a decimal (`send(t, 1)` for one decimal place). It can be called from any section, any number of times. **Nothing goes on unless you call `send`**, so `return;` simply ends the section.

The template **JSON message every second** (Template list in Properties, or **JSON every 1 s** under FUNCTIONS in the node library) sends text, numbers, arrays and the connected inputs as one JSON message each second; change `every(1000)` for another interval.

The template **JSON → value** does the opposite: it takes one field out of a JSON message (`field` in its code, `"sum"` at first) and sends only its value, e.g. `{"sum":true}` → `true`, for an LED, relay or number input that cannot read JSON.

**The board, drawn.** Parts look like the things in your hand (an LED, a button, a servo). Drag them, and the CPU, to where you like them; **⇅ Tidy both sides** puts everything back, and the boxes of the program in columns: inputs, what is done with them, outputs, in the order of the parts. The camera is a part too: **Camera** in PARTS puts it in the board's camera connector, and its node appears in the CPU program. While there is no program yet, the board has most of the width.

**🖨 Wiring diagram** (above the board) opens the board on a page of its own, with a table of every connection, to print, save as PDF and solder by.

**Click a box to read what it does.** Its Properties begin with one or two plain sentences, with its own settings, such as *“LED lights up when it gets 1 or any text. It stays on until it gets 0 or off.”* (`public/nodesays.js`). The document in 📄 In words has them too.

**The board makes the boxes.** The NODES tab lists only what has not moved to the board yet. Every part you add on the left, and everything you tick on the CPU, puts its boxes into the program on the right by itself: inputs left, outputs right, and a C/C++ box between them. Removing a part or a tick takes them out again. The C/C++ box does nothing until ⚙ Gen code, or you, write it. **Something added to a part** (`public/extras.js`): click the part; after an input the list **＋ Add a timer, counter, limit …** puts one behind it (timer, counter, count, press on / press off, only when held, average, thermostat, change of range …), and before an output **＋ Add something before it …** has go on later, stay on longer, change of range or your own C/C++. Their settings are right there, the card on the board names them, and ✕ takes one out.

**⚙ Gen code** (toolbar) makes the program from the whole design: the parts on the left and what you wrote it should do. **✦ Write it with AI** uses your own AI key, **⧉ Copy for another AI** needs none, and **✎ Write it yourself** opens the C/C++ box. Once there is a program the button reads **⟳ Update code** and changes the program instead of starting again. A **board design** from EXAMPLES takes the place of the project on screen, program and text included (Undo brings it back; what was saved stays saved).

**📄 In words.** At the top of the right pane, **⌘ Program** shows the flow and **📄 In words** a page on which you write what the project should do, as you would tell a person, in any language. With the wiring on the left it becomes one document: board, wiring table, what it should do, and the program there is so far. An AI can write the whole program from it:

- **✦ Make the program**: the ✦ AI window writes it, tests it on the PC and repairs it (your own AI key).
- **⧉ Copy for any AI**: no key needed. Paste it into Claude, ChatGPT or another AI. For a *Microflow program*, copy the AI's whole answer and press **📥 Paste its answer**: the program is on the canvas (Undo takes it back). Or ask for a plain *Arduino program* or a *PlatformIO project*.
- **⤓ Save**: the document as a text file.

The text is saved with the project.

**Ready-made functions.** Nothing to include: a node that uses one gets it, on the board and in ▶ Simulate alike (`lib/codelib.js`). A function or variable of the same name in the node's own code wins. The list is also under the code in Properties, next to **New to code?**, which explains variable, `if`, JSON and C++ in a few words.

*Time*

| Function | What it does |
| --- | --- |
| `every(ms)` | true once every so many milliseconds: if (every(1000)) … in loop |
| `startTimer(name, ms)` | starts (or starts again) a timer with a name of yours: startTimer("lamp", 80) |
| `timerDone(name)` | true once, when that timer is over: ask it in loop |
| `timerOn(name)` | is that timer still running? |
| `stopTimer(name)` | stops it: timerDone will not come |

*Ping (does a message come back, and how fast?)*

| Function | What it does |
| --- | --- |
| `pingNext()` | the next ping to send, as text: {"seq":1,"t":1234} (its number and this board's time) |
| `pingBack(text)` | a text came back: true when it is a ping of this board, not counted before |
| `pingMs()` | how long the last one took, in milliseconds |
| `pingResult()` | all of it as JSON: {"seq":…,"rtt_ms":…,"received":…,"lost":…} |
| `pingSilent(ms)` | true once, when nothing came back for that long: ask it in loop |

*Text*

| Function | What it does |
| --- | --- |
| `checksum(text)` | a number (0 to 65535) made from a text: the same on both sides = it arrived unchanged |

*Machine (devices with a loopback and a limit input, buttons, lamps, alarm)*

| Function | What it does |
| --- | --- |
| `machineDevice(n, name, seconds, home, loopback, limit)` | in setup: device n, the longest time to its limit (0 = any), whether the limit must open again between two moves, and which of its two inputs are wired |
| `machineButton(n, command, hold)` | in setup: button n gives this command (hold: 1 when pressed, 0 when let go) |
| `machineSensor(n)` | in setup: sensor n is wired |
| `machineMessage(from, value)` | in On message: reads the inputs, the buttons and the commands of the control panel |
| `machineRun()` | in loop: works the machine ten times a second; true when it is time to send its state |
| `machineAlarm` | what is wrong, or "none". Set it to stop everything until the command reset |
| `deviceOn(n, on)` | switches device n on or off |
| `deviceIsOn(n)` | is it switched on? |
| `deviceRuns(n)` | is it on, and does its loopback input say so? |
| `deviceStillOn(n)` | does its loopback input say that it is still on? |
| `deviceAtLimit(n, simulated)` | it runs and has reached its limit. simulated: used when no limit input is wired |
| `deviceLimit(n, simulated)` | its limit input, whether it runs or not |
| `deviceHasLimit(n)` | is its limit input wired? |
| `deviceIsBack(n)` | may it start again (its limit has opened)? |
| `sensorOn(n, simulated)` | sensor n |
| `lampOn(n, on)` | lamp n |
| `deviceNews()` | true when a device changed: time to send deviceList() |
| `deviceList()` | all devices for the control panel's I/O list |
| `deviceChanged(n)` | true when the output pin of device n must change |
| `lampChanged(n)` | the same for a lamp |
| `lampIsOn(n)` | is lamp n on? |

Example, a lamp that flashes for each value that comes in: `LED = 1; startTimer("lamp", 80);` in *On message*, and `if (timerDone("lamp")) LED = 0;` in *loop()*. The machine examples (lifting platform, reflow oven …) are written with the machine functions: their code holds only what the machine does.

**Scoping.** Every C/C++ node gets a C++ namespace of its own, so its variables and functions are private: two C/C++ nodes can both have a `count`. Values enter only as `value` and the input variables, and leave only through `send`.

**No hardware access.** Code that uses hardware is refused when you save or build, with the line and the node to use instead:

| In code                                                                                   | Use instead                                         |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `pinMode`, `digitalRead`, `digitalWrite`, interrupts, `pulseIn`, `tone`, `shiftOut`, …    | Input pin, Output pin                                 |
| `analogRead`, `analogWrite`, `ledc…`, `dacWrite`                                          | Input pin (potentiometer), Output pin (brightness)    |
| `Serial`, `Serial1`, `Serial2`                                                            | `send(…)` to a Debug node                           |
| `WiFi`, `mqtt`, `Wire`, `SPI`, `ESP`, BLE, OTA                                            | Radio in/out (MQTT, ESP-NOW, I2C), BLE, Web nodes   |
| `EEPROM`, `Preferences`, `SPIFFS`, `LittleFS`, `SD`                                       | not yet: storage will come as special functions     |
| chip drivers (`gpio_…`, `esp_…`, `uart_…`, …), registers (`REG_WRITE`, `volatile`, `asm`) | the hardware nodes                                  |

Comments and text in quotes are not checked, and names that merely start alike (`adc_value`, `digitalWriter`) are fine. Nodes cannot take these names as variable names either. Flows saved with the former **Pins** box load as before, without it: code that used those pins is then refused, so wire Input pin / Output pin nodes in its place.

**Checks.** Microflow also rejects unbalanced brackets, `#include` and `#line`, and warns about endless loops and, on chips other than the ESP32, about `delay()`. The endless loops it finds include waiting for something that cannot change meanwhile (`while (BTN1 == 0);`), counting the wrong way and a `byte` that should pass 255. **Watchdog** (a tick on the CPU, ESP32 boards; 10 s unless you change it, 5–600 s) restarts the board by itself when the program hangs all the same. Closing a C/C++ node's code (✕ or Esc) runs a syntax check (missing `;`, brackets, `delay()`, hardware access…): with problems it lists them and offers **Keep editing** or **Close anyway**. **Cancel**, beside ✕, closes the window and puts the code back as it was when it opened (Undo brings the cancelled code back). **⚙ Check with compiler**, under the code, compiles the chip's flow for the selected board with the real Arduino compiler (nothing is uploaded) and lists the errors with their lines; the first time for a board takes minutes, later checks less. Compiler errors name the node and box, e.g. `AND gate: on message:4:1: error: 'sendd' was not declared`.

**Simulation.** ▶ Simulate runs the code on this PC (`lib/cppsim.js` reads and runs it; no compiler is needed): `setup()`, `loop()` and On message, with C++ number types (`7 / 2` is 3, an `int` wraps at 32 bits), `String`, `char` arrays with `snprintf`, `Json` and the JSON helpers, arrays, structs with fields, enums, references, functions, `static` and `shared` variables, `#define` of a value, and the usual Arduino functions (`millis`, `map`, `constrain`, `random`, math, …). All templates under FUNCTIONS and all examples run, except the camera code of `freenove-s3-camera`.

- **Not in the simulation:** pointers (other than `const char*`), templates and `std::`, lambdas, functions inside a struct, `#if`, `CameraBmp` and the camera sensor. A node with such code passes values through unchanged, and the console says why, with the line; on the board it runs normally.
- **Errors while running** (division by zero, an index outside an array, a loop that never ends) are shown in the console with their line, and that node stops until the next start.
- **`delay()`** keeps only its own node waiting (values that arrive wait their turn, up to 20 on a board). On ESP32 boards too: a node with `delay()` runs in a task of its own. On other chips `delay()` stops the whole board; use `every()` or a timer there. `delayMicroseconds()` and waiting in a `while` stop everything on every chip. `loop()` runs about every 10 to 15 ms, less often than on a board, and one that sends the same value in every pass is shown 4 times a second.
- It is not the compiler: types are checked less strictly, and speed and memory are the PC's. Use **⚙ Check with compiler** before uploading.

Example **C/C++ AND gate** (file `arduino-and-gate`): two Input pin nodes read buttons on GPIO 4 and 5 and are wired into a C/C++ node, where they are `bool BTN_A` and `bool BTN_B`; it sends `1` while both are pressed, else `0`, to the LED, and a second C/C++ node counts how often that happened with its own `count`. Below, Switch A and Switch B (`SW_A`, `SW_B`) are wired into one C/C++ node that ANDs them.

### Advanced node settings

Some nodes have **Advanced settings** in Properties, folded away until you open them (they open by themselves when one is in use).

**Radio out (MQTT)**

| Setting            | Use                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Broker             | A broker for this node only: `host`, `host:port` or `mqtt://host:port`. Blank = the flow's broker (Device panel). No TLS (`mqtts://`): the board connects in plain MQTT.                         |
| Client ID          | Its MQTT client ID; blank = `<Device ID>-<node id>`. Must differ from every other client on that broker.                                                                                         |
| Username, Password | The login for that broker. The password is hidden while typing and left out of **Export** (enter it again after importing); saved flows on this PC keep it, like the WiFi password.              |
| Payload            | What is published: the incoming value (default), **fixed text**, a **template** (`{"t":{{payload}}}`), or the **complete msg** (Node-RED language: the message with this node's Message fields). |

With a broker of its own, the board keeps a second MQTT connection for this node: it connects once WiFi is up and reconnects after 5, 10, 20, then every 30 s. Messages sent while it is not connected are dropped (QoS 0), as are messages from the PC simulation until it has connected. The flow's broker stays in use for everything else (debug, tests, other nodes).

**Threshold**

| Setting       | Use                                                                                                                                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Refresh every | `0` = off. Otherwise, so many ms after the last value arrived (at least 100), it checks that value again and, if it still passes, sends it again; then again every period until a new value arrives. Receivers that start late, or a display, keep getting the current value. |

### Settings ⚙: Node-RED or Arduino language

The gear at the bottom of the green bar opens **Settings**. Its first option is the **language** of the flow: how values travel between its nodes. The choice is saved with the flow, and new flows start with the language chosen last. Flows saved before this setting existed use Arduino.

|                 | Node-RED                                                                                                                                | Arduino                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| On a wire       | A JSON message, like Node-RED's `msg`: `{"payload":1,"topic":"SW1"}`                                                                    | A plain value: `1`, `21.5`, `on` |
| Nodes           | Work on `msg.payload` and pass the other fields on                                                                                      | Work on the value                |
| Message box     | Each node has one, prefilled (inputs: `{"topic":"<variable name>"}`, others `{}`); its fields are added to what the node sends          | -                                |
| C/C++ node code | C++: `value` = `msg.payload`, `msg` = the whole message, `send(x)` keeps the message's fields, `sendMsg(Json()…)` sends a whole message | C++: `value`, `send(x)`          |
| Debug           | **Output**: `msg.payload` or the complete message                                                                                       | The value                        |
| Firmware        | Slightly larger (message handling)                                                                                                      | Smallest                         |

The badge next to the flow name shows the language (click it to open Settings). Both languages run entirely on the board: code is C++ in both, since the chips cannot run JavaScript. The PC simulation builds the same messages as the firmware.

In Node-RED language, a node sends: the new payload, then the fields of its Message box, then the fields of the message it received. A Switch named `DOOR` sends `{"payload":1,"topic":"DOOR"}`; a Template with Message `{"room":"lab"}` after it sends `{"payload":"door 1","room":"lab","topic":"DOOR"}`. `payload` cannot be set in a Message box: the node sets it. Radio out, Web out, Display and Output pin nodes use `msg.payload`. Example **Node-RED messages** shows a reading travelling with its topic and room, and a C/C++ node combining `bool DOOR` with `String CHECK`.

### Radio in / Radio out: MQTT, ESP-NOW or I2C

MQTT, ESP-NOW, Bluetooth, the web page, the board's own broker and the hotspot are inside the chip: tick them on the CPU in Peripheral devices and their boxes are in the program (`public/chipuses.js`); click the name for one more. Each way of sending has its own name and colour (I2C goes over wires, so it is a part: PARTS → **Another board (I2C)**; a sensor or a screen brings its own I2C with it): **MQTT in/out** (purple), **ESP-NOW in/out** (orange), **BLE in/out** (Bluetooth, blue), **I2C in/out** (grey) and **Local MQTT in/out** (green); the box itself says which one it is. All but BLE are one kind of box, called Radio in / Radio out below: **Protocol** in its Properties changes one into another, and its given name and variable follow. (`public/radiokinds.js`)

**Radio in** and **Radio out** (formerly MQTT in/out; saved flows load unchanged with MQTT) choose their transport under **Protocol** in Properties. Only the fields for that protocol are shown.

| Protocol           | Needs                   | Radio out                                                                    | Radio in                                                             |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **MQTT**           | WiFi + broker           | publishes to the topic                                                       | subscribes (`+`/`#`)                                                 |
| **ESP-NOW**        | ESP32 boards, no router | broadcasts topic + payload (≤ about 180 bytes) to every ESP32 on the channel | keeps messages whose topic matches                                   |
| **I2C controller** | any board, 3 wires      | writes the value to the peripheral address                                   | polls the address every _Poll every_ ms and passes on each new value |
| **I2C peripheral** | ESP32 board             | sets the reply returned to the controller's polls                            | receives what the controller writes                                  |

- **ESP-NOW channel:** boards that join WiFi use the router's channel; boards without WiFi (Release builds without remote update or MQTT) use the channel set in the box, so set it to your router's channel when both kinds talk. Messages are not encrypted.
- **I2C:** one role per board; all I2C boxes on a board share SDA/SCL (switching a box to I2C fills in the board's usual pins: ESP32 21/22, ESP32-S3/C3 8/9, ESP8266 4/5). Wire SDA, SCL and GND between boards with 4.7 kΩ pull-ups to 3.3 V, and keep wires under about 1 m. Messages are up to 120 bytes.
- **Simulator:** ESP-NOW loops back to the simulated board's own Radio in boxes; I2C is logged as board-only.

**ESP-NOW samples** (files in `examples/`, each with tests):

| Sample                       | Board          | Shows                                                                          |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------ |
| ESP-NOW loopback (one board) | any ESP32      | Radio out → Radio in on one chip (flow and topics; not the radio path)         |
| Lesson 8 · ESP-NOW link      | 2 × Freenove   | each board lights the RGB LED of the other, no router                          |
| ESP-NOW sensor (sender)      | any ESP32      | knob in % broadcast as `sensor/<device>/level`                                 |
| ESP-NOW display (receiver)   | TTGO T-Display | levels from all senders on the screen; alarm above 80 % sent back over ESP-NOW |
| ESP-NOW ↔ MQTT gateway       | ESP32 on WiFi  | ESP-NOW levels published to the broker; MQTT commands broadcast over ESP-NOW   |

Saved flows from before Radio in/out are updated once when the app starts: boxes still named "MQTT in"/"MQTT out" become "Radio in"/"Radio out" with protocol MQTT; custom names are kept.

**Local MQTT (this board is the broker).** Choose **Local MQTT** as the protocol and the board runs its own MQTT broker on your network (ESP32 boards; the `sMQTTBroker` library is installed on the first compile). Its Radio out boxes publish there, and its Radio in boxes receive what other boards, PCs (e.g. MQTT Explorer, Node-RED) and this board's own Radio out publish, with `+` and `#` wildcards. Clients connect to `mqtt://<board IP>:<port>` (1883 by default; the address is printed on USB serial once WiFi is up), with the optional username and password set in the boxes. All Local MQTT boxes on a board share one port and login. No outside broker is needed for this, so a release build with only Local MQTT runs without one; give the board a fixed IP in your router so clients always find it. QoS 0; retained messages are kept in RAM until the board restarts.

### Lessons

Eight **Lesson** flows (files `examples/learn-*.json`) teach the boxes step by step; for one node at a time, use **❓ Help example** in Node properties. Each runs in **▶ Simulate** (no board needed), and explains what to try in its description:

| Lesson                  | Teaches                                                                    |
| ----------------------- | -------------------------------------------------------------------------- |
| 1 · Hello, flow         | Inject (manual and repeating), Debug, how a payload travels                |
| 2 · Button and lamp | Two boxes: button → LED |
| 3 · Blink | Three boxes: button → blink while on → LED; time without delay() |
| 4 · Knob and brightness | Two boxes: knob → LED brightness; the knob is read with 8 bits, 0 to 255, just what the lamp takes |
| 5 · Logic | Two buttons and one lamp: it goes on only while both are pressed (AND) |
| 6 · MQTT remote control | Two boxes: MQTT in → LED; Test board sends the real MQTT message |
| 7 · Decisions | One line of five boxes: Temperature → MQTT out ⇢ MQTT in (the same topic) → above 30? → Door |
| 8 · ESP-NOW link | Two boards (8A, 8B), four boxes each: Inject → ESP-NOW out ⇢ the other board: ESP-NOW in → RGB LED |

Where the board has an RGB LED of its own, that is the lamp (not in Lesson 4, whose lamp gets brighter and darker). The files in `examples/` keep their first names (`learn-11-logic.json` is Lesson 5): saved copies find their lesson by them. A saved copy with an old number asks to open the new one. Numbers 9 to 11 are free for more lessons; the examples from #12 on keep theirs.

The **Template messages** example shows Template turning raw values into JSON and readable text.

### Bluetooth link (ESP32)

**BLE out** and **BLE in** connect boards that are close together (Bluetooth LE, roughly 10–30 m indoors) without WiFi or a broker. Boards that use the same **link name** hear each other. There is no pairing and there are no roles: any number of boards can share a link, and one flow can use several links. A board does not receive its own messages.

- Connectionless: each value is broadcast as a non-connectable advertisement for 250 ms (company ID `0xFFFF`, a 3-byte id derived from the link name, and a sequence number so receivers deliver it once). It suits a few values per second, such as buttons, readings or commands, but not streaming. Delivery is not acknowledged.
- Values are text up to 20 bytes; longer values are cut.
- ESP32, ESP32-C3 and ESP32-S3 only (ESP8266 has no Bluetooth). When WiFi is also on, the receiver scans half of the time so WiFi keeps its share of the radio.
- Flows with BLE nodes are built with the **Minimal SPIFFS** partition scheme (1.9 MB app, OTA kept), because Bluetooth and WiFi together do not fit the default 1.25 MB. After adding BLE nodes, upload over USB the first time. Remote updates work after that.

**BLE phone** lets a phone connect to the board over Bluetooth (Nordic UART service, under the Bluetooth name you give it). Each line the phone sends comes out of the node; any value sent into the node goes to the phone as a line. One BLE phone node per board, and not together with BLE out. Example **#69** drives four outputs with `out <1-4|all> <on|off|toggle>` and answers with `{"out":[..]}`; see [Phone as a device](#phone-as-a-device).

**The same chat over three links:** **#76** (MQTT), **#77** (ESP-NOW) and **#78** (Bluetooth) are one program for two Freenove ESP32-S3 WROOM CAM boards (`say`, `led`, `ping` in the terminal). #77 and #78 need no WiFi, router or broker; `ping` shows how fast each link is. One link per program, so a fault shows which link it is.

The **Bluetooth link (two boards)** example sends the BOOT button (GPIO 0) and drives the LED (GPIO 2). Upload the same flow to two ESP32 boards, and pressing BOOT on one lights the LED on the other.

### Built-in display (LILYGO TTGO T-Display)

Choose **ESP32 · LILYGO TTGO T-Display (1.14″ LCD)**. The ST7789V screen (240 × 135, landscape) is wired as MOSI 19, SCLK 18, CS 5, DC 16, RST 23 and backlight 4 (per LILYGO's wiki), so those pins are reserved; flows that use them are refused. The two buttons are GPIO 0 (also BOOT) and GPIO 35 (input-only).

The **Display** node (OUTPUT) writes its label plus the payload on a row of the screen: rows 0–6, small/medium/large text, eight colours, and optional text shown at boot. ⚙ on the box sets the place, size and colour. The text itself can also say them, from C/C++, MQTT or the terminal: `LCD1 = "{row 3}{left 60}{yellow}Hello\nWorld";` with `\n` (next line), `{row 0-6}`, `{left pixels}`, `{small}` `{medium}` `{large}`, a colour (`{white}` `{green}` `{yellow}` `{cyan}` `{orange}` `{red}` `{magenta}` `{blue}`) and `{clear}`. With a value: `LCD1 = String("{red}") + TEMP;`. “A new text” sets whether it replaces the old one, comes on top (the old lines move down) or at the bottom (they move up); a screen that shows messages starts with “on top”. In 🧪 Upload & Test, Red, Green … beside the message send it in that colour. An OLED, a character LCD and a colour display wired to the board (Output pin box) have the same ⚙, words and lines; a word a display has no use for (a colour on an OLED) is left out. All of it on one page: `docs/displays.md`. The payload passes through, so it can also go to MQTT. Debug builds add the terminal command `lcd <row> <text>` / `lcd clear`. The PC simulator draws a virtual LCD next to the virtual pins.

Firmware uses the Adafruit ST7789 and GFX libraries ("Adafruit ST7735 and ST7789 Library"), installed on the first build. The **TTGO T-Display demo** example shows a title, both buttons, an analog input and MQTT text, with two tests.

### Built-in OLED (Heltec WiFi Kit 32)

Boards with a 0.96″ SSD1306 OLED (128 × 64) take Display nodes too: **ESP32 · Heltec WiFi Kit 32 V2** (OLED on I2C SDA 4, SCL 15, reset 16, screen power Vext on GPIO 21; LED 25, PRG button 0) and **ESP32-S3 · Heltec WiFi Kit 32 V3** (SDA 17, SCL 18, reset 21, Vext 36; LED 35, PRG button 0). The screen's pins are not offered for other nodes; other I2C parts can share its bus. The OLED shows the same rows 0–6 in small white text (21 characters a row); the size and colour of a Display node are ignored there. The Adafruit SSD1306 and GFX libraries are installed on the first build. If the OLED does not answer at start-up the flow runs without it.

**ESP32-S3 · Waveshare ESP32-S3-ETH / POE-ETH (Ethernet W5500)** (also sold as SKU 28771; ESP32-S3R8, 16 MB flash) has a W5500 Ethernet chip and an RJ45 socket on the board (SCK 13, MISO 12, MOSI 11, CS 14, INT 10, RST 9). Choosing it sets the Device panel's LAN connection to **Ethernet** with those pins; WiFi can still be chosen. Pins follow [Waveshare's wiki](https://www.waveshare.com/wiki/ESP32-S3-ETH):
- The board drawing shows its two 20-pin headers seen from the top (component side), with the USB-C at the bottom: left IO43 … VBUS, right IO33 … IO20. The pin names are printed on the bottom, where left and right are the other way round.
- Not offered to nodes: the W5500 (9–14), the TF card (4–7), the octal PSRAM (33–37, on the header but wired to the PSRAM) and USB (19, 20).
- Offered: 0–3, 15–18, 21 (the WS2812 RGB LED) and 38–48. The camera connector uses 1–3, 15, 18 and 38–48, so these are free only without a camera.
- I2C defaults to the camera bus: SDA 48, SCL 47.
- It builds for 16 MB of flash (3 MB per program slot).
- **Camera:** the Camera node and the Image sensor work with its camera connector (the OV5640 of Waveshare's kit; OV2640 / OV3660 fit too), with Waveshare's pins: XCLK 3, SDA 48, SCL 47, D0–D7 41 45 46 42 40 38 15 18, VSYNC 1, HREF 2, PCLK 39. Microflow switches the camera's power on (GPIO 8 LOW, CAM_ENABLE) before starting it. Those pins are free for other parts while the flow has no camera; with a camera they are the camera's, and the board check names the free ones (0, 16, 17, 21, 43, 44). Pictures use its 8 MB PSRAM, with the same limits as the Freenove board. Example: **ESP32-S3-ETH · camera web page over Ethernet** (after 13_ETH_Web_CAM).
- Examples, after Waveshare's demos: **ESP32-S3-ETH · LED web page over Ethernet** (06_WiFi_STA + 10_ETH_DHCP: a page switches an LED on GPIO18), **ESP32-S3-ETH · I/O test** (01_IO_Test: the header pins on and off one by one, 300 ms apart, without the PSRAM pins 33–37) and **ESP32-S3-ETH · RGB LED colour show and web page** (02_RGB_LED: the onboard WS2812 on GPIO 21 plays Waveshare's colour sequence; a page over Ethernet picks a colour and the brightness).

**ESP32-S3 · LILYGO T-ETH-Lite S3 (Ethernet W5500, Camera Shield)** (ESP32-S3-WROOM-1 N16R8) has a W5500 (SCK 10, MISO 11, MOSI 12, CS 9, INT 13, RST 14), an RJ45 socket and a TF card slot (CS 42, SCK 7, MISO 5, MOSI 6). **It has no USB socket:** connect a USB-serial adapter (5V to 5V-IN, GND to GND, RX to TXD, TX to RXD, DTR to IO0, RTS to RST; without the last two, hold BOOT and press RST before an upload). Its Camera Shield (OV5640 or OV2640) uses XCLK 45, SDA 38, SCL 39, RESET 47, D0–D7 17 8 3 18 16 1 2 41, VSYNC 40, HREF 48, PCLK 15; GPIO 46 switches the IR-CUT filter. With the camera, 0, 4, 19, 20 and 21 stay free. Example **#82** shows the picture on a web page over Ethernet.

### RGB LEDs and strips (WS2812 / NeoPixel)

In Peripheral devices, **RGB LED / strip (WS2812, NeoPixel)** is one LED or a strip on one data pin. Set the number of LEDs, the colour order (GRB for most) and the brightness at start. Its Output pin node (named `RGB<pin>`) takes a colour:
- a name: red, green, blue, white, yellow, cyan, magenta, orange, purple, pink, off
- `#ff8000`, `ff8000` or `255,128,0`; `on` / `1` is white, `off` / `0` is dark
- `3:red` sets LED 3 only (0 is the first); without it, every LED
- JSON: `{"r":255,"g":128,"b":0}`, `{"color":"red","led":3}`, `{"brightness":80}`

Other values are ignored. In a C/C++ node, write `RGB21 = "red";`. It works on ESP32 and ESP8266 boards (not the Luckfox). The Adafruit NeoPixel library is installed on the first build. In the simulator the colour is shown in the log, and the pin lights while any LED is on.
- Its USB-C is the chip's own USB.

### Board checks

Choose the board in the Device panel: NodeMCU, ESP32 Dev Module, LILYGO TTGO T-Display, Heltec WiFi Kit 32 V2 or V3 (built-in 0.96″ OLED), ESP32-C3 SuperMini (16 pins, USB-C is the chip's own USB), ESP32-C3 Mini dev board (ESP32-C3-MINI-1, 2 × 15 pins, dual Type-C: the socket beside the USB-serial chip (CH343P or CH340K) is UART0, which the serial monitor uses; the other is the chip's own USB, whose GPIO 18/19 are also on the header; uploaded through that socket, Serial and the terminal move to it, and a flow using GPIO 18/19 gets a warning), ESP32-C6 SuperMini (20 pins; its USB-C is the chip's own USB, so uploads and the serial monitor use it with any baud rate), ESP32-S3 or Freenove ESP32-S3 WROOM CAM (camera, octal PSRAM). Click or right-click the board card under Board for a drawing of the board with every pin labelled, the pins the flow uses highlighted, and what each USB socket is for. The panel checks pins live:

**🔍 Chip info** (beside the serial port and ↻ in the Device panel) reads the ESP8266 / ESP32 chip on the port with esptool: its type, package and revision, CPU cores and clock, radio (WiFi, Bluetooth, 802.15.4), internal SRAM, flash (size, maker, ID, in the package or not), PSRAM in the package, crystal, USB (the chip's own USB or which USB-serial bridge) and MAC. It lists the Microflow boards that fit (same chip, the flash and PSRAM their build expects), with a button to choose one, and the board's **I2C pins**: the default pair, the pins any I2C bus can use (ESP32 chips route I2C to any GPIO that can drive; the ESP8266 does it in software), strapping pins that need care, and pins an I2C pull-up would stop from starting (ESP32 GPIO12, S3 GPIO45, ESP8266 GPIO15). To find the pins a device is actually wired to, send `i2c scan` to a Debug build. The board restarts; it is not changed. With Local serial the server reads it (the serial monitor lets go of the port and connects again); with Web Serial, and for guests, the browser does (esptool-js). A PSRAM chip beside the ESP32 (WROVER modules) is not visible to esptool.

**🔍 Test this board** (board map) reads the chip the same way, but always asks for the port first. On the PC running Microflow (localhost) it lists that PC's COM ports; a board plugged in while the list is open is marked “just plugged in”. Opened as a web site from another computer, it uses the browser's own port list (Chrome or Edge), because the board is on that computer; the server PC's ports are folded away below, labelled as such. For a board with two USB sockets (Freenove ESP32-S3, dual Type-C ESP32-C3) it says which one to use, and tells the person when the port chosen is the JTAG one.

- **Errors** block firmware: flash pins (GPIO 6–11 on ESP8266/ESP32), pins the chip lacks, outputs on ESP32 input-only pins 34–39, and analog reads on pins without a usable ADC. ADC2 is excluded on ESP32 because it doesn't work while WiFi is on.
- **Warnings** flag boot strapping pins, pins shared with UART or USB, a pin used as both input and output, and nodes that can never run.

Pins are chip GPIO numbers, not NodeMCU D-labels.

**Pin guide:** selecting a node that uses a pin shows advice for the chosen board under Node properties. It says whether the pin can do what the node needs (input, output, PWM, analog), flags input-only pins, pins without an internal pull-up, display pins and boot pins, and lists suitable pins as buttons; click one to use it. The guide follows the same rules as the board check.

### Board web page, JSON API and Terminal

With **Web in** or **Web out** nodes, the board runs a web server on port 80. The full URL is shown on each node in the flowchart: the board's IP once it is known from chip status or telemetry, or `http://<board IP>` until then. In host simulation the URL points to this PC.

| Request            | Does                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /`            | Page with the live values, an input box per Web in, and a terminal.                                                                                                |
| `GET /api`         | `{"<Web out name>": value, …}`, with `null` until a value is set.                                                                                                  |
| `GET /api/<name>`  | `{"<name>": value}` for one Web out.                                                                                                                               |
| `POST /api/<name>` | The body (any JSON: number, object, …) goes to the Web in nodes named `<name>`. The flow runs, then the reply is `GET /api`, so one request does input and output. An HTML form's field `value` (or `?value=`) works too. |
| `POST /terminal`   | One terminal line, with a plain-text reply.                                                                                                                        |

- Web out values that already are JSON (numbers, `true`/`false`/`null`, objects, arrays, strings) pass unchanged. Other text becomes a JSON string.
- Give a Web in and a Web out the same name to make a read/write variable, for example `led`.
- CORS is open and there is no login. Anyone on the same network can read and post, so use it only on a network you trust.
- Web nodes need WiFi, so a release build with Web nodes still starts WiFi and the MQTT client.

**Terminal** nodes fire on `<command> <data>` typed in any terminal: USB serial, the test terminal (over USB or MQTT), or the board page. Debug builds route the line through the test terminal. Release builds read USB serial for Terminal nodes only. Built-in command words such as `gpio` or `send` cannot be used. In the simulator, use the test terminal, `POST /sim/terminal`, or the page at `/sim/`. The simulator also serves the API at `/sim/api`.

The **Web API + terminal** example switches the LED from `POST /api/led` (`1`/`0`) or by typing `led 1`. It also publishes a light reading, and echoes `say <text>` or a posted `/api/message` as JSON.

## Ask AI (Copilot or Gemini)

**Right-click** a node in the palette (left) for ready-made questions about it. (On the canvas, right-click opens copy and paste instead.) For example, right-clicking **Throttle** offers _"How do I use the throttle in Node-RED (the delay node in rate-limit mode)? Show a simple example flow."_ Clicking a question copies it; **Copy first + open Copilot/Gemini** also opens the AI. Most boxes work like Node-RED's, so its answers apply; hardware and Radio boxes add ESP32/Arduino questions.

(The tab is hidden since update 50.5: ask **✦ AI** in the toolbar, or right-click a part in the palette.) The **Ask AI** tab (right-hand panel) suggests questions made from the selected node: what it does, what feeds it and where its value goes, its pin, its type conversions and any warning the checks give about it. Click one to put it in the box and copy it (edit it and copy again if you like); while the tab is open, selecting another node updates the suggestions. Or use the question box: type your own question and press **Copy question** (or **Ctrl+Enter**) to put it on the clipboard. With **Add context** ticked (the default), the copied text starts with one paragraph about your setup: Microflow, the board, the flow language and the selected node with its settings (never passwords, keys or WiFi details); the box and Recent questions keep just your question. The tab also lists recent questions and has **Open Copilot** / **Open Gemini** (which copy the question too). The AI opens in its own window docked at the right edge of the screen, because these sites cannot be shown inside another page; paste the question with Ctrl+V. **Shift + right-click** (and right-click in text fields) keeps the browser's own menu. Do not paste passwords or WiFi keys into an AI.

## Test over MQTT

Start the built-in broker (Upload → MQTT broker → This PC), or run one such as Mosquitto, and enter its URL and optional credentials. Two buttons at the bottom choose where the flow runs: **▶ Simulate** (on this PC) and **▶ Start real** (on the board, see [PC input emulation](#pc-input-emulation-hardware-in-the-loop)); **■ Stop** ends either. Restart the runtime after editing the flow.

- **▶ Simulate** (optional tool, for trying a flow before a board is available) runs the flow on the host against the real broker. Nodes execute depth-first, in the same order as on the device, using the same topics. Hardware is simulated: the **Virtual pins** strip shows output pins and lets you toggle digital inputs or set analog values. While simulating, **Input pin** boxes on a button or GPIO input part also get **PUSH** (held = pressed) and an **OFF / ON** switch (click to flip): pressed drives the pin to its active level, LOW with the internal pull-up (a button to GND) and HIGH with a floating input. So with a pull-up a pressed button reads `0`; a Toggle or Pulse after it reacts to 0→1, i.e. on release. Blank Device ID simulates as `sim`.
- **Monitoring the board over MQTT** starts by itself after uploading a debug build with MQTT (when a Broker URL is set). It doesn't execute the flow. It listens to the board's status, telemetry, debug and flow topics. ▶ on a manual inject node publishes to the board's inject topic, so you trigger the real chip.

### Broker loopback test

**⇄ Test broker (loopback)**, under the Broker URL, checks the broker on its own, with no board. The PC connects with the configured URL and credentials, then subscribes to a private random topic (`microflow/_loopback/<random>`). It sends 5 QoS 0 messages and 1 QoS 1 message to itself, timing each round trip and the broker's acknowledgement (PUBACK).

Run it first when MQTT tests fail. If it fails, the problem is the broker URL, credentials, permissions or network; if it passes, look at the board. It doesn't prove the _board_ can reach the broker; **Verify board** checks that.

### Public test broker

**Use public test broker** (next to MQTT CONNECTION) fills in `mqtt://test.mosquitto.org:1883` for the PC and `test.mosquitto.org` for the board. Re-upload so the board uses it. Anyone can read a public broker, so:

- **Unique topics:** put `{{device}}` in Radio in/out topics, e.g. `microflow/{{device}}/led`. The firmware replaces it with the board's Device ID, the simulator with `sim`, and tests with the target device, so topics never collide with other users.
- **Only your board:** while monitoring a board over MQTT, the runtime listens to that one board's topics, so other people's boards don't appear under Devices.
- **No secrets:** never send passwords or private data through it.

### MQTT broker board (ESP32 / ESP32-S3)

**⇄** in the left bar programs an ESP32, ESP32-S3 or ESP32-C3 as your own MQTT broker on the LAN, replacing the public broker. Choose the board and its USB port, optionally a fixed IP (recommended, or reserve the address in the router) and a client username/password, then **Build and upload broker**. The app installs the `sMQTTBroker` library if needed, uploads, and checks the board over USB. It then shows `mqtt://<ip>:1883` (also `microflow-broker.local`) and **Use this broker for this editor and new uploads**, which sets the Broker URL, Firmware broker host/port and credentials. Upload your flows again so the boards use it, and keep the broker board powered.

**Heartbeat:** the broker reports itself like a Microflow board (retained `microflow/<id>/status` online, telemetry every heartbeat interval, default 30 s, and ping → pong), so it appears under Devices. Clients that miss their MQTT keep-alive are dropped after 1.5 × their interval; since the library has no Last Will, the broker publishes a dropped Microflow board's retained `offline` itself.

**TTGO T-Display:** the screen shows the broker's URL (`mqtt://<ip>:<port>`, plus `mqtt://microflow-broker.local:<port>`), login, clients, messages, WiFi signal and uptime at reset, when WiFi connects or drops, and when either button (GPIO 0 or 35) is pressed, then turns the backlight off after the screen on time (default 60 s, 0 = always on).

**Boards with a built-in OLED** (Heltec WiFi Kit 32 V2 / V3) show the same on it, in short rows (`<ip>:<port>`, `microflow-broker.local`, clients, messages, signal, uptime); the PRG / BOOT button wakes it.

**Other boards: an I2C OLED, if one is connected.** With **Show the broker on an I2C OLED if one is connected** ticked (the default), the broker looks at start-up for a 128 × 64 SSD1306 OLED at I2C address 0x3C or 0x3D on the board's usual I2C pins (shown in the form, e.g. SDA 21 / SCL 22 on an ESP32, 8 / 9 on an ESP32-C3) and, if one answers, shows its status there; the BOOT button wakes it. Without an OLED the broker runs as before. SH1106 OLEDs (often 1.3″) are not supported.

Limits: MQTT 3.1.1, QoS 0, plain TCP (no TLS), retained messages only until the broker restarts, and a handful of clients (an ESP32 handles roughly 5–10 connections well). Exposing it to the internet through router port forwarding works, but traffic and passwords then cross the internet unencrypted; prefer a VPN to your home network for remote access.

### Test cases

**Tests** (after saving the flow) stores repeatable test cases with the flow in SQLite. A test is a list of steps:

- **Publish** a payload to a topic.
- **Expect** a message on a topic (wildcards allowed) that matches _equals_, _contains_, _regex_, _≥ number_, _≤ number_ or _any_, within a timeout.
- **Expect none** asserts that a topic stays quiet for a duration.
- **Wait**.

`{{device}}` in topics and payloads is replaced with the target Device ID. The same suite therefore runs against the simulator (`sim`) or any board: set the Device ID, or press **Use** in **Devices**. New tests are pre-filled from the flow's MQTT inputs, outputs and debug nodes.

Expectations only count messages that arrive after the latest publish, and retained messages are ignored. Failures report what was actually seen. The latest 20 results per test are kept; the badge shows the last outcome.

Host tests support `mqtt://`, `mqtts://`, `ws://` and `wss://`.

## Device telemetry

Generated firmware uses the topic prefix `microflow/<Device ID>`. A blank Device ID becomes `microflow-<chip id>`.

- `…/status` is `online`, retained, with a last-will `offline`.
- `…/telemetry` carries uptime, free heap, RSSI, IP, build ID, board and flow name. It's sent every 30 s if telemetry is on.
- `…/debug/<node id>` receives debug output.
- `…/inject/<node id>` triggers manual inject nodes.

**Devices** lists every board heard while the runtime runs (either mode), with its status and last telemetry. It also shows which saved upload its build ID belongs to, so stale firmware is easy to spot. Turn telemetry off to save airtime; status and injects still work.

## Control panels

**🎛 Control panels** in the left rail opens `/controlpanel` (also `/control.html`) in its own tab; on the web that is `https://<your domain>/controlpanel`. A control panel is an operator screen that controls and watches boards over MQTT.

- **Controls:** switch, push button, slider and setpoint.
- **Indicators:** lamp, value, gauge, bar, trend chart, camera picture and board status.
- **Mimic symbols:** tank, pump, valve, pipe, motor, fan, heater and light. Each one moves or lights up with its value, and a click can switch it.
- **Decoration:** text, picture and frame. Under **⚙ Panel settings** you can also give the panel a background picture, such as a photo of the machine or a plan of the room.

**Design** mode has a palette, the panel and the properties of the selected widget.

- Click a widget in the palette, or drag it onto the panel.
- Drag to move (10 px grid; hold Shift for no grid). Drag the orange corner to resize.
- Arrow keys nudge, Delete removes, Ctrl+D copies, Ctrl+Z / Ctrl+Y undo and redo, and Ctrl+S saves.

**Run** mode scales the panel to the window, and ⛶ shows it full screen. **New** starts an empty panel or a ready-made one from `examples/panels/`. The **⋯** menu duplicates, exports, imports and deletes panels.

Each widget reads `microflow/<Device ID>/<topic>` and sends to a topic of its own. On the board, these are a Radio out (retained) and a Radio in.

- The Device ID is the panel's, unless the widget names another board.
- A topic starting with `/` is used as written.
- **Field** picks a value out of a JSON payload, for example `out.1` from `{"out":[0,1,0,0]}`.
- Camera pictures come from `cameraPublish("<topic>")` in a C/C++ node.

A ready-made panel goes with example **#68**, *Freenove ESP32-S3 WROOM CAM · control panel (MQTT)*. It has 4 inputs as lamps, 4 outputs as switches and as the mimic symbols they drive, and the camera's latest picture with a 📷 button. To use it:

1. Upload #68.
2. Make a panel from the template.
3. In ⚙ Panel settings, enter the board's Device ID and broker.

Five ready-made **machine panels** can be tried at once, with no board and no broker: an *auto loader and unloader* (PCB line, **#70**), a *reflow oven* (**#71**), a *bottle filling line* (**#72**), a *batch mixing tank* (**#73**) and a *lifting platform* (**#74**: a lift that goes back to its start position at the empty sensor, with UP and DOWN by hand). Choose one under **＋ New** and leave the broker blank: the machine is simulated on the Microflow server. The same machine runs on any WiFi board as the example with that number; then give the panel the board's broker and Device ID. Without a broker nothing real is switched.

For a real machine, use **🔌 I/O pins** on the right of these panels. Choose the board (default: ESP32-S3 development kit) and the pins. Each device has three: an **output** that switches it on, a **loopback** input (a contact to GND that closes when it really is on) and a **condition** input (a contact to GND that closes at its limit position). The list shows which pins are free, in use, to be used with care, or not usable, and why. **🗺 Pin diagram** opens a page with a drawing of the board and every connection, which you can print. **Make the program** then saves a flow for that board, ready to upload. If a loopback does not answer within 1 second, or a device does not reach its limit in time, all outputs go off until RESET. A loopback or condition without a pin is simulated, so it is not checked. Temperatures, levels and progress are calculated, not measured. This is not an emergency stop: that must be a hard-wired switch that cuts the power.

**⬇ App: a program for operators.** **⬇ App** makes one Windows file (`.exe`, about 100 MB) with the panel in it. Copy it to the operator's PC and start it: it needs no Microflow, Node or installation. It opens the panel in a window of its own; operators can use it but not change it. It reaches the machine over the network (Ethernet or Wi-Fi) in one of these ways:

- **An MQTT broker on the network**, the same as the board's.
- **The operator's PC is the broker:** the board connects to that PC (port 1883; the program shows the PC's address). Enter that address, the user and the password in the board's Device panel, give the PC a fixed address, and allow the program in the Windows firewall on private networks. The board is without a broker while the program is closed: the machine examples then stop with CONNECTION LOST.
- **Simulated machine** (machine panels): to try the program without a board.

Operators can change this with **⚙ Connection**, unless **Fix the connection** was ticked. A password is stored unencrypted, in the program file if you put it there and in the operator's Windows profile (`%LOCALAPPDATA%\Microflow Panel`); traffic to the PC's own broker is not encrypted either, so keep it on a private network. The program is not signed: Windows may warn at the first start (More info → Run anyway). Changes to the panel need a new program. The Microflow server must run on 64-bit Windows with Node 25.5 or later to make it.

The Microflow server keeps one MQTT connection per open panel. Pages never publish: they only name the widget that was used, and the server builds the topic and payload from the saved panel. The broker password stays on the server. Each account sees only its own panels (an admin sees all), and guests have none.

### Phone as a device

An Android phone can act as a board for a control panel: a camera, a GPS tracker and a Bluetooth bridge to an ESP32, which carries out the panel's commands. Open `https://<your domain>/phone/` in Chrome on the phone (⋯ > **Phone as a device** in the control panel shows the address), sign in, and add it to the home screen to install it as an app.

1. Pick the panel whose broker the phone should use, give the phone an ID (letters, digits, `-` and `_`), choose how often to take a picture, the picture size and the camera, and tap **Start**.
2. Optionally tap **Connect Bluetooth** and choose the ESP32 (once per session; Android asks each time).

The phone talks only to Microflow, and the server publishes for it on the panel's broker under `microflow/<phone ID>/`:

| Topic | What |
|---|---|
| `status` | `online` / `offline` (retained; offline is also the MQTT last will) |
| `state` | JSON: `every`, `gps`, `gpsOn`, `torch`, `ble`, `bleName`, `camera`, `front`, `battery`, `lastCommand` (retained) |
| `gps` | JSON `{lat, lon, acc}` when the phone moves, at least every 30 s (retained) |
| `cam` | pictures, in the same parts as the board camera, so the Camera widget shows them |
| `ble` | each line the ESP32 sends over Bluetooth (retained) |
| `log` | the answer to each command |
| `cmd/set` | commands to the phone |

Commands: `snap`, `every <2-3600|off>`, `gps on|off`, `torch on|off`, `vibrate [ms]`, `say <text>`, `camera front|back`, `ble <text>` (sends a line to the ESP32), `ble disconnect` and `status`.

The **Phone device** panel template has a camera, a map, the phone's switches and four outputs on the ESP32 of example **#69** (*BLE phone, 4 outputs*). The **Map** widget (Indicators) shows a position on OpenStreetMap from JSON `{lat, lon}` or `lat,lon` text.

**Robot page:** **☰ → Robot** (`/robot.html`) drives an ESP32 the phone rides with: drive buttons and arrow keys, speed, moving pictures, map, torch, two outputs and what the board reads. It makes a panel named *Phone robot* by itself and shows the link for the phone as a QR code. The board program is example **#79** (TTGO T-Display, Bluetooth by the phone) or **#80** (the same over WiFi and MQTT, without a phone). The page repeats an order while a button is held or **Keep going** is on; the board stops its motors by itself after half a second without one. One ESP32 takes one phone at a time.

**Remote control:** **☰ → Remote control** (`/robot.html`) is one page with a tab for each: **Robot**, **Garage door** (a door moved by example **#81** over WiFi and MQTT, or **#85** by the Bluetooth of the phone beside it, TTGO; relay GPIO 13, sensor GPIO 21, buzzer GPIO 17; change `KEY` in its program before a real door is connected), **Direct** (example **#83**: the board serves its own remote control on your WiFi, with nothing in between), **Phones** (other Android phones, at most 6: their pictures, position, torch and voice, and the outputs of an ESP32 connected to them by Bluetooth) and **More screens** (the control panels). **📱 Use on a phone** shows a QR code that opens the same screen on a phone as a remote control; the first time the phone logs in with your account. In a Display box, `{address}` in the boot text becomes the board's IP address.

**Without MQTT:** leave the panel's broker blank. The Microflow server then passes everything directly between the panel and the phones that chose it, with the same widgets and commands. Values are kept only while the panel or a phone is connected. Boards still need a broker. After **Take a picture**, the Camera widget shows how long the picture took (`took 0.85 s`), so a panel with a broker and one without can be compared.

Limits: the page must stay open and on screen (it keeps the screen on), because Android stops the camera, GPS and Bluetooth of a page in the background. Web Bluetooth needs Chrome on Android, and the site must be HTTPS (or localhost).

## Board Doctor (diagnostic program)

**🩺 Board Doctor** in the left rail opens `/diagnostic` in its own tab. It tests an ESP32-S3 board (first sample: ESP32-S3 Dev Module; the other ESP32-S3 boards with a pin picture work too) or the 30-pin ESP32-C3 Mini dev board.

1. **Update program**: choose the board and upload *Board Doctor* over USB (**Detect chip** finds the PSRAM type). The first time must be USB.
2. **Connect** by USB, MQTT (Device ID) or Bluetooth (the board shows up as "Board Doctor"; Chrome or Edge).
3. **Auto test**: 16 tests of the chip, memory, flash, clock, WiFi, Bluetooth and pins. The pin check uses only the chip's weak resistors, so nothing is driven. **Menu test**: BOOT button, RGB LED, wire test, full pin test (unplug everything first), I2C search. **Pins**: click a pin on the board's picture to switch or read it. **Speed**: CPU, memory, flash and the connection. **Report**: print or save.

**Two boards**: two boards wired pin to pin, for a test program that uses both (both run Board Doctor, on this PC's USB, with their GND joined). Before the test program starts, it finds which pin is wired to which, checks each wire both ways (open wires, wires that touch, joined pins, pins held HIGH) and measures how fast each wire can switch: square waves from 1 kHz to 40 MHz, counted on the other board. Optionally it compares with the wires you expect and a speed you need. A test program can run the same check: `POST /api/doctor/pair` (`{"a":"COM5","b":"COM6","expect":"4-4,5-5","minHz":1000000}`), or `node tools/mfpair.js COM5 COM6` without Microflow (JSON, exit code 1 on a fail).

Three ways to update the program: **USB**, **WiFi (OTA)** and **MQTT (OTA)**. Board Doctor accepts all three (`otaVia: "both"`), and the page can put one of your saved flows on the board the same way, keeping remote update on.

A USB upload puts the WiFi name and password on the board, and the page then shows the board's IP address. The broker (**Set up…** in the MQTT box) can be a local one or a public one; a spare ESP32 can be the local one (MQTT broker board).

Without the page: in any serial monitor (115200 baud) or Bluetooth terminal app type `menu`, a test's number, or `auto`. A PASS covers the listed tests only.

## Upload to a microcontroller

### Board check before a USB upload

Before compiling, a USB upload (and the MQTT broker board's upload) checks the target. First, the serial port must be connected: if it is not, the upload stops and lists the ports it found. Second, the chip on that port must be the one the chosen board is built for (ESP8266, ESP32, ESP32-S3, -C3 or -C6). It reads the chip with esptool, which comes with the ESP32 core; this resets the board once. A different chip stops the upload with buttons to switch to a board for that chip, so nothing is compiled or flashed for the wrong board. When the chip does not answer (some boards need BOOT held), the upload goes ahead with a warning.

### Serial monitor

Use the port refresh button to choose a USB serial adapter; detection doesn't require Arduino CLI.

- **Local serial** connects through the JavaScript server.
- **Web Serial** uses the browser's own port chooser. It needs Chrome or Edge in a secure context (HTTPS or localhost), and its selection doesn't fill the upload port field.

Choose 115200 baud for generated firmware. Monitor connections are released before upload. Other programs, such as Arduino IDE's monitor, must also release the port.

### Chip status over the serial terminal

When a serial connection is open, through **Local serial** or **Web Serial**, the **Chip status** card asks the firmware `mf?` every 2 s. It shows the board ID, build (and whether it matches your last upload), WiFi state with IP and signal, MQTT state, free heap and uptime. Status replies are kept out of the console; everything else the board prints still appears there.

The card explains problems in plain words: wrong WiFi password, broker unreachable, bad MQTT credentials, no reply (busy, crashed or not Microflow firmware), or unreadable data. Unreadable data usually means a crash loop: the boot ROM prints at 74880 baud. **⟲ Reset board** pulses the reset line (RTS) with GPIO0 released, like pressing RST, over either transport. Untick **Auto** to stop polling. The card needs 115200 baud and firmware uploaded by this version of Microflow.

Web Serial needs Chrome or Edge, and `http://127.0.0.1` or HTTPS. The browser's port picker chooses the board, so the server never opens the port.

### Compile and flash

Install [Arduino CLI](https://docs.arduino.cc/arduino-cli/getting-started/) (on Windows: `winget install --id ArduinoSA.CLI --exact`, found in `C:\Program Files\Arduino CLI` even before the terminal sees the new PATH) and put it on PATH, or set `ARDUINO_CLI` to its path. Arduino IDE 2 bundles one at `C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe`. The first build for a board family installs its core (ESP32, ESP8266) and the libraries it needs, PubSubClient included, which takes several minutes. To install them ahead of time instead:

```powershell
arduino-cli config init
arduino-cli config add board_manager.additional_urls https://arduino.esp8266.com/stable/package_esp8266com_index.json
arduino-cli config add board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp8266:esp8266
arduino-cli core install esp32:esp32
arduino-cli lib install PubSubClient
```

Enter WiFi credentials, the firmware broker's LAN hostname or IP and port, and the USB serial port. The WiFi SSID and password are saved automatically in the local SQLite database (`settings` table, plain text) and refilled next time, in any browser; **Forget WiFi** deletes them. Other non-secret fields are remembered per browser. Then use one of:

- **Preview firmware** shows the generated `.ino`, its build ID and the board warnings.
- **✓ Compile** builds without a board and reports flash and RAM usage. The bar turns amber at 75 % and red at 90 %.
- **🧪 Upload & Test** (top bar) → **↥ Upload** compiles, then flashes. **🧪 Test board** (toolbar) has the USB connection, terminal and tests, without upload.

**Speech (ESP32-S3):** **Voice command** (INPUT) recognises spoken commands offline with a PDM microphone on two pins, **CLK** and **DATA** (e.g. SPM1423 / MP34DT01; XIAO ESP32S3 Sense: CLK 42, DATA 41), using Espressif's ESP-SR in the ESP32 Arduino core (3.x). Each line of **Commands** is one command, and | separates phrases that mean the same (`lights on | turn on the light`); English words only. It sends the command (its first phrase) or its number; **Listening** waits for the wake word "Hi ESP" or listens always. It needs an ESP32-S3 with 16 MB flash and PSRAM (e.g. N16R8): the build uses the "ESP SR 16M" partition scheme, which uploads the speech models too. One Voice command box per chip. **Speak** (OUTPUT, ESP32 boards) says the text it receives (English, SAM synthesizer; ESP8266Audio + ESP8266SAM libraries, installed on the first build) through an I2S amplifier such as MAX98357A (**BCLK**, **LRC**, **DIN** pins); `{{payload}}` in its text is the value received, and Voice command stops listening while it talks. In **▶ Simulate**, a Voice command box has a text field and 🎤 (the browser's speech recognition), matched against its commands, and Speak talks through the PC's speakers. New boxes get pins that suit the board.

**PWA (phone keyboard):** the **PWA** node (INPUT) links a phone page that looks like a keyboard to the board over MQTT, with JSON both ways: the phone sends `{"key":"7"}` on `microflow/<device>/pwa/<node id>/in`, and the node sends on the key (`7`, `Enter`, …) or the whole JSON; what reaches the node's input is shown on the phone (retained on `…/out`): `{"text":"Door open","image":"alert"}` or plain text. Keys: **Keyboard** (digits, letters, Space, Enter, Back), **Keypad** (0–9, * #, arrows, OK) or **Custom** (rows of labels as JSON); no toggles, only keys. **Images** (JSON, name → URL or data URI) are static pictures the page carries, chosen by the board with `{"image":"name"}`; a small picture can also come over MQTT as a data URI (the MQTT buffer is 8 KB on ESP32 boards, 2 KB on ESP8266). A wire back into the PWA node (keys → logic → phone) is allowed: its input only shows on the phone. **📱 Publish test page** (Properties) writes the page (`index.html`, `pwa.json`, manifest, service worker, icon) to the project's `pwa/<name>/` folder (`<name>` = the node's variable name in lower case, e.g. PHONE → `pwa/phone/`) and opens it at `/pwa/<name>/`; `http://localhost:3500/pwa/` lists every published page: served by Microflow it talks through ▶ Simulate (or the board being monitored), no broker needed. That folder is also the installable PWA: copy it to any HTTPS static host (GitHub Pages, Netlify…) and set **Broker WebSocket URL** (`wss://…`) in the node, or on the phone with ⚙ (broker, Device ID, login); the page then uses MQTT over WebSocket (mqtt.js) and the board plain MQTT on the same broker. **⬇ pwa.json** downloads the page's settings. **Phone setup (QR code):** once the folder is on a static host, enter its address in **Published page address**; Properties then show a QR code (and Copy link) that opens the page on the phone already set up with the broker WebSocket URL and the board's Device ID (no passwords in it; a login is entered on the phone with ⚙). Then Add to Home screen installs it. (QR code generator: Kazuhiko Arase, MIT licence, `public/vendor/qrcode.js`.)

**Phone panel (switches, toggle or push buttons):** the `phone-panel/` folder is a ready-made phone app with 1 to 10 switches, toggle buttons or push buttons. Each phone chooses the style, the names, the broker (EMQX Cloud Serverless or a public one), the login and the board's Device ID in its own ⚙ Setup, and can lock it with a PIN. Put the folder once on a free HTTPS host such as Cloudflare Pages; its `README.md` has the steps. The board side is example **#56 Phone switch panel (ESP32-C3)**: a PWA node, a C/C++ node that keeps the states and sets the pins, and the state sent back so the phone shows the board's real state. The quick way is the **Phone** part (PARTS → PHONE): add it like any other part, click it on the board, then **📱 Set up** in its Properties (`public/phonecontrol.js`). It turns the board's relays, LEDs and outputs (up to 10) into switches. It adds the same logic to the CPU program (or updates it), ticks WiFi and MQTT, puts the broker and a Device ID in the Device panel, and shows a QR code for **micrologiclink.com/pwa** set up for this board. The QR code is the key, one per phone: the set-up window lists the phones (names, **＋ Add a phone**, **Remove**, up to 20), each gets its own random access key and its own QR code, the firmware lists the keys (the C/C++ node's `PANEL_KEYS`), and the board ignores every command without one of them (`"k"` in the panel's JSON); the code also carries the cloud broker's password, so phones need no typing. The codes are shown only behind the login and kept under the account (`phone_keys` table, `PUT /api/device-ids/:id/phones`; Account › My boards › 📱 QR shows each phone's code again). **Remove** a phone and upload: only that phone is locked out, the others keep working. **Pairing:** each phone makes up its own code once (`t` in the JSON, kept on the phone, never in a link), and the board pairs each key with the first phone that uses it (`phonePair()` in the C/C++ node, kept in flash with the outputs' states: `lib/keepfw.js`), then answers only that phone, so a copy of a QR code is useless once its phone has opened it. The button adds a Terminal node (`phone`): `phone status` lists the phones, `phone unpair N` (or `all`) lets phone N pair again, over USB with no upload. It all happens on the board: neither mode needs the PC on, and cloud mode needs only Cloudflare (the panel) and the broker. Links copied from a phone's ⚙ Setup carry neither the key nor the password. ESP8266 boards get the public brokers on port 1883, as they can't use TLS. Its **This board, on your WiFi (no internet needed)** choice uses no broker at all: the board serves the panel itself (Web in, Web out and a Web page node, MQTT off), at `http://<Device ID>.local/` or its IP address, so the phone controls it on the home WiFi even when the internet is down. ESP8266 web pages now answer by name (mDNS) like ESP32 ones. Each board gets its own Device ID, kept under the logged-in account on the server (`device_ids` table, `/api/device-ids`; a guest's in the browser): the button offers a new one when the Device panel's ID already belongs to another of your boards, asks before moving an ID from one board to another, and never gives one account's ID to another. The Account window lists them under **My boards** (with **Free**). **🔒 Security**, in the Phone's Properties, explains who can switch the board in each mode, logins and PINs, what this board uses now and which phones (by name) can switch it, the plain-http key on the home WiFi, and what keys don't cover (the USB cable, a lost phone until it is removed and the board re-uploaded).

**Relays through updates and power cuts:** a Relay or GPIO output part has **At restart**: **Off** (as before) or **As it was**. As it was saves the output's on / off state in flash (ESP32: Preferences / NVS; ESP8266: EEPROM, one sector write 1 s after the last change) and sets it back at boot before the pin becomes an output, so a firmware update, a reset or a power cut doesn't turn the relay off (it drops out only while the chip restarts, about a second). C/C++ nodes read it with `keptOn("R1")` (the output's name), so their own state starts as the pin does: the relay products' terminal logic and the Phone's switches do, and the phone shows the real state. Other boards start the output off and say so in the warnings (`lib/keepfw.js`). Leave it Off for loads that must not start by themselves after a power cut. Built-in products nobody changed follow the shipped copy when the server starts.

**Search the palette:** the left palette's tabs (PARTS, EXAMPLES, and NODES when it is shown) and its search box stay at the top while the list scrolls; the box searches the open tab and keeps its words when you switch tabs (so "relay" can be looked up on each). On PARTS and EXAMPLES every word must be in an item's name or tooltip; Enter opens the first match. What each tab does is in its tooltip. On NODES the box shows only the nodes that match what you type: their name, group, help text or Node-RED name ("timer", "radio", "mqtt"); every word must match, and groups without a match hide. Searching for "gpio" or "pin" also tells how to add a pin from PARTS. Enter adds the outlined match (a name match comes first), Esc clears, and **/** anywhere outside a text field jumps to the box.

**Custom nodes:** select two or more nodes (Ctrl+click, or drag a box around them), then **◈ Save as custom node** in Properties: give it a name and a description, and (by default) the selected nodes are replaced by one box. Wires that came into the group go to its **input** nodes, wires that left it come from its **output** nodes. The library is the **CUSTOM** group at the end of the node library (left): click an entry to add a box, × removes it from the library. It is stored with the app's settings, so every flow can use it; each box carries a copy of its nodes, so a flow with boxes also works on another PC. A box's Properties list what is inside, let you set the **pins** of its hardware nodes for that box (two boxes, two sets of pins), **Unpack** it back into its nodes (to see or edit them; Ctrl+Z undoes) and **Update library copy**. Before analysis, firmware and simulation the server expands each box into its nodes (variable names get _1, _2 … per box; boxes may contain boxes, up to 4 levels); messages name them as "Box · Node", and in the simulator the box flashes and shows the last value.


**Checks before running:** **▶ Simulate** runs the flow as it is on screen (no saving or compiling needed); with unsaved changes it asks first: **Save & simulate**, **Simulate without saving** or **Cancel**. Runs on a real board (▶ Start real) need the board to run this flow: when the chip's flow (nodes, settings, wires, board) changed since its last upload from this app, or was never uploaded from it, they offer **Upload first**, **Continue anyway** or **Cancel**. An edit while a simulation runs shows **Edited since ▶ Simulate** with **↻ Restart**, since the simulation keeps the flow it started with.

**Console and right panel:** in Chrome and Edge the console is not shown: the terminal is in 🧪 Test board and 🧪 Upload & Test, and a failed compile shows its reason in a window. What follows about the Console is for a browser without Web Serial. There the debug console is the **Console** tab of the right panel (beside Device, Node and Ask AI). It shows one channel at a time: **Simulation** (simulator, MQTT tests, Real board monitoring and what the board prints), **Upload** (compile, upload and board checks) or **All**; errors and warnings join the channel last started. It switches by itself: ▶ Simulate and ▶ Start real open it on Simulation, Compile and Upload on Upload. Drag the right panel's left edge to make it wider or narrower (240 px up to 60 % of the window; ←/→ on the focused edge, Shift for bigger steps); the width is remembered, and a double-click on the edge resets it.

**Progress bar:** compiling and uploading show a bar at the top of the screen with the step (detecting libraries, compiling the sketch, libraries and board core, linking, uploading), the percentage, the time so far and about how long is left. Compiling runs arduino-cli with `--verbose` to see its steps (the command lines are kept out of the console); how long each step took is remembered per board in `builds/<board>/timing.json`, so the estimate is close from the second build on. USB uploads follow esptool's percentages, remote updates their own.

Builds use a persistent per-board cache under `builds/<board>/`, so recompiles are incremental. Each board's sketch is overwritten, so old builds containing credentials don't pile up. Every compile and upload is logged with its build ID, sizes and errors under **Builds & uploads** (rail ⧗). `ARDUINO_CLI_TIMEOUT` (ms, default 300000) bounds a single CLI call.

A board on the network:

- **Must reach the broker.** `127.0.0.1` on a board means the board itself.
- **Uses plain MQTT** over WiFiClient to save resources. Exception: with **Firmware broker port 8883**, ESP32 boards connect with TLS (`WiFiClientSecure`), as cloud brokers such as EMQX Cloud Serverless require. The board checks the broker's certificate against root certificates for Let's Encrypt, Amazon, DigiCert and Google, which it carries in its firmware (`lib/mqtttlsfw.js`). TLS takes about 40 KB of RAM while connected. Other boards refuse port 8883 with a message.
- **Has your credentials in its firmware.** WiFi/MQTT credentials are embedded in the generated source and the `builds/` folder. Saved WiFi credentials are also in the SQLite database, so don't share `data/microflow.sqlite`. Flow exports never contain credentials.

### Test terminal

**Serial monitor:** on the Console tab's Simulation view, unless ▶ Simulate was the last one started, a strip at the top shows the board's serial output. Pick the **Baud** (default 115200, which the Microflow firmware uses), press **▶ Start** to open the serial port chosen in the Device panel (Local serial or Web Serial) and **■ Stop** to close it again (e.g. before an upload). The line box sends text to the board. The baud rate is shared with the Device panel; boards with built-in USB serial ignore it. While it is open the board's text appears there instead of in the console list.

**⌨ Terminal** (in the Console tab's bar) is a command line for testing the chip directly, without changing the flow. Commands go **via USB serial** (Local serial or Web Serial, once connected in the Device panel) or **via MQTT** (`microflow/<id>/cmd`, reply on `…/cmd/reply`; uses Device ID and Broker URL, so no cable is needed). ↑/↓ recalls earlier commands; the buttons send common ones.

| Command                                                                             | Does                                                                                     |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `help`, `status`                                                                    | List commands; build, ID, uptime, free heap, WiFi and MQTT state                         |
| `wifi`, `wifi scan`                                                                 | Current network; nearby networks with signal and channel                                 |
| `gpio read <pin>` · `gpio write <pin> <0\|1>` · `gpio mode <pin> <in\|pullup\|out>` | Test pins (only the board's usable GPIO; no output on input-only pins)                   |
| `adc [pin]` · `pwm <pin> <0-255>`                                                   | Read the ADC (default A0 / first ADC1 pin); drive PWM                                    |
| `i2c scan`                                                                          | Finds I2C devices on every pair of pins (a display that does not answer: which SDA/SCL it is really on). Nothing found: on ESP32 OLED boards it powers the screen (Vext GPIO21 LOW), resets it (GPIO16) and tries again. ESP32 and ESP8266. The flow's I2C buses are given back afterwards; the other scanned pins are left as inputs, so send `reboot` if the flow drives any. Pins whose line rises too slowly for I2C (e.g. GPIO0 with the BOOT button) are skipped. Also a Quick test in the Test window |
| `nodes` · `send <node> <payload>`                                                   | List the flow's nodes; inject a payload into any node to test part of the flow           |
| `inject` · `inject <name> [payload]`                                                | List the Inject nodes; fire one by its variable name, with its own or another payload    |
| `camera`                                                                            | Camera node: take a picture now, whatever its input is; replies with the picture address |
| `pub <topic> <payload>`                                                             | Publish from the board                                                                   |
| `echo <text>` · `reboot`                                                            | Connection check; restart the chip                                                       |

A command line is at most 512 characters; a longer one is refused ("the line is longer than 512 characters"), not run cut short.

**Baud rate:** Microflow firmware always talks at **115200**. The Baud rate selector can be changed while connected. **Auto-detect baud** (under the selector, or in the terminal warning) tries common rates, asks `mf?`, and keeps the readable one; it takes about 6 s. If a USB command gets no readable reply, the terminal says so and offers **Use 115200**, **Auto-detect baud** and **Reset board**. Readable text only at **74880** is the ESP8266 boot ROM, not a baud setting: a short burst after a reset is normal, but repeating `Fatal exception` lines mean the chip is crash-looping. Auto-detect reports this and offers to reset the board and detect again.

The terminal is part of **Debug** builds only; Release builds leave it out. Over USB, replies start with "» ". The PC simulator answers the same commands with virtual pins.

### Dev mode (ESP32-S3 with PSRAM): self-test and crash reports

Debug builds for the Freenove ESP32-S3 WROOM CAM (N8R8 / N16R8) add `dev` commands that answer in JSON:
- `dev info`, `dev heap`, `dev tasks`: the chip, memory and FreeRTOS tasks.
- `dev nodes`: each node's calls and run time.
- `dev trace`: the last 2048 values the nodes received, kept in PSRAM.
- `dev crash`: which node ran at the last crash, plus its backtrace from the core dump.
- `dev selftest`: checks memory, PSRAM, flash, the stack and the loop.

`node tools/mfdev.js check COM3[,COM7,…]` runs them on one or several boards from the command line and turns crash addresses into source lines. It is made for scripts and AI agents: JSON output, and exit code 1 when a check fails. See [docs/dev-mode.md](docs/dev-mode.md).

### Luckfox boards and Remote Installer

On a Luckfox Pico Ultra W, flows run on the board's Linux: Microflow's runtime is the `microflow` service, with a web panel on port 1880. Upload (SSH) installs it once, then uploads flows. [Remote Installer](../remote-installer) (a desktop app, `C:\Projects\remote-installer`) looks after the board around it: Wi-Fi, USB network, password, Tailscale / Cloudflare and the camera. The two open each other:

- **Open / close it from Microflow:** **🧰** in the left rail, and the 🧰 box in the Luckfox upload dialog, show whether Remote Installer is running.
  - **▶ Open Remote Installer** starts it. From the Luckfox dialog it opens on *Luckfox → Microflow* with the board's address and user filled in.
  - **■ Close Remote Installer** asks it to close, as its window's ✕ does. If it is in the middle of something it asks first; then **Force close** ends it.
  - It looks for `..\remote-installer\dist\RemoteInstaller.exe`, then `..\remote-installer\app.py` (run with Python). If it isn't found, the box asks for its path (**Set path…**: the exe, its `app.py`, or its folder). Only Remote Installer itself is accepted, and only an admin may change the path.
  - These buttons work only when Microflow is used on the PC that runs it (not as a guest, not through a proxy), since that's where the window opens.
- **Microflow Manager** (`microflow_manager.py`, built by Remote Installer's `build.ps1` into `dist\MicroflowManager.exe`) is a small app made from Remote Installer's parts that only looks after Microflow's runtime on a board: connect over SSH, **⬇ Download & install** (Node.js, the runtime, the `microflow` service), update, status, start / restart / stop, log, uninstall. In Microflow, **🧰 → Microflow Manager** (also under the Luckfox dialog's 🧰 box):
  - **⬇ Install** copies the build to `%LOCALAPPDATA%\Programs\Microflow Manager` and adds a Start menu shortcut. When a newer build appears it offers **⬆ Update**. **Uninstall** removes that copy and the shortcut (not the build).
  - **▶ Open** / **■ Close** / **Force close** work as for Remote Installer, on this PC only. It must be closed to install, update or uninstall.
  - **⬇ Download .exe** saves `MicroflowManager.exe` for another Windows PC (any signed-in user; it runs without installing).
  - The build is looked for beside Remote Installer's program (its `dist` folder), so **Set path…** above finds it too. Windows only.
- **Microflow → Remote Installer by link:** the dialog's *or open it by link* uses `remoteinstaller://ssh?host=…&user=…&tab=microflow`, which also works from another PC's browser. Turn on *Tools → Allow web pages to open this program* in Remote Installer once. The link carries no password and never connects by itself.
- **Camera (MIS5001, SC3336):** on the Luckfox, the Camera node's pictures come from Remote Installer's camera server, ri-cam (*Luckfox → Camera → Start camera at boot*, once). The runtime asks it for the node's width (`/snapshot.jpg?width=640`), serves the picture at `/camera/<node id>.jpg`, and reports `"camera"` in `/mf`: `real` with the size and time per picture, or `simulated` with the reason (then it serves the numbered test picture). One picture at a time: a shot while the last one is still being made is left out and counted (`skipped`). See the *Luckfox · Camera web page* example.
- **Remote Installer → Microflow:** *Luckfox → Microflow* shows whether the runtime is installed and running, its flow, problems and real pins. It also has **Open web panel**, **Show log** (`journalctl -u microflow`), **Restart** and **Stop**. **Open Microflow for this board** opens `http://localhost:3500/?linuxHost=<ip>&linuxUser=<user>`, which fills in the board for Upload (SSH). Microflow only remembers it: nothing connects or uploads.

### WiFi and MQTT are optional (single chip)

Untick **WiFi and MQTT (untick for a single chip)** in the Device panel and the chip never starts WiFi or MQTT, even in a Debug build: no telemetry, MQTT tests or remote update, and no network name, password or broker needed. Upload and the test terminal use USB. Boxes that need the network (Radio in/out over MQTT, Web, PWA, local broker radios) are refused with a message naming them. Leave it ticked (the default) for the IDE's debugging over MQTT.

### USB test build (WiFi off, status on serial)

For a bench test without the network, tick **USB test (WiFi off, status on serial)** in the Device panel and upload over USB. WiFi stays off (no MQTT, telemetry or remote update; boxes that need WiFi, such as Radio out over MQTT or Web, are refused). Open a serial monitor at 115200 baud: the board prints the pin modes at start (`GPIO 2: INPUT_PULLUP <- Input pin (IN2)`), every value each box handles (`[1234 ms] Output pin (OUT6) -> 1`) and the flow's pin levels every 2 s (`[pins] GPIO 2=1 GPIO 6=1`). Untick it for normal builds.

### PC input emulation (hardware-in-the-loop)

Test the real board while the PC plays its inputs: the flow runs on the chip, outputs (GPIO, PWM, Pulse, Display) and communication (WiFi, MQTT, Bluetooth, web page) are real, and an input box reads the value set on the PC once you use its control (until then, its real pin). An Input pin with **I/O** set to *Simulated* never reads the pin.

1. In the Device panel choose a **Debug** build and upload (every Debug build has the PC test channel).
2. Press **▶ Start real**. It connects the serial port if needed (Web Serial asks for the port), then checks before starting:

   | Check                       | Fails when                                                                                              |
   | --------------------------- | ------------------------------------------------------------------------------------------------------- |
   | Serial port connected       | no port chosen, or the port cannot be opened                                                            |
   | Baud rate                   | not 115200 (the firmware's rate)                                                                        |
   | Device answers (handshake)  | no reply to `mf?` (wrong port, no Microflow Debug firmware) or unreadable data (wrong baud, crash loop) |
   | Firmware has the PC test channel | a release build, or an older firmware                                                     |
   | Board runs this flow        | only a warning: the board has an older build of the flow                                                |
   | Commands reach the board    | the board does not answer the `emu` command                                                             |

   When every check passes, the run starts; otherwise the dialog says what to fix and offers **↻ Check again**.

**The boxes are the controls.** While it runs, every box has a **yellow outline**, and nothing in the flow changes between emulation and the real circuit (the same nodes, the same firmware options):

- **Input pin on a button or GPIO input part**: **PUSH** (held = pressed), an **OFF / ON** switch (ON = pressed, OFF = released) and **REAL** (read the real pin again). With a pull-up, pressed reads LOW, like a button to GND.
- **Input pin on a potentiometer**: a slider sets the value the board reads (0–4095, or 0–1023 on ESP8266); **REAL** reads the pin again.
- **Input pin on a sensor, and ADC capture** (temperature, voltage, oscilloscope probe, gyroscope…): type a value and press Enter (or **PC**): the board sends it at the node's interval instead of reading the sensor (`emu node <node id> <value>`), so no sensor needs to be wired. **REAL** reads the sensor again.
- **Output pin** boxes show **HIGH** / **LOW**, **PWM <duty>** or **PULSE** as the real board reports them; on a servo, stepper or I2C display they show the value they act on (angle, text…), and every box shows the last value it handled.
- **Inject ▶** and Switch / Push button boxes fire on the board over USB.

The **PC INPUTS** strip lists the flow's input pins (Input pin on a level or a potentiometer). Each starts on its real pin; click a GPIO to drive it from the PC (a pull-up button goes LOW first, like pressing it), move an ADC slider, or click **real** to hand the pin back. Switch and Push button boxes fire on the board (`send <node> <payload>`). While it runs, the board reports every box's output, so the GPIO circles, Oscilloscopes and node flashes show what the real board does. **■ Stop** returns all inputs to the real pins.

**On and off over serial.** The simulation is part of every Debug build and is **off after every reset**: the flow then runs exactly as usual and reports nothing. `sim on` in any serial terminal (115200 baud) switches it on, `sim off` hands every input back to its pin or sensor and stops the reports, `sim` shows the state (also `"sim":0|1` in the `mf?` reply). ▶ Start real and ■ Stop send the same commands. Outputs stay real. Every node takes a value with `send <node id> <value>`, C/C++ nodes too (they cannot read pins themselves).

In the terminal: `emu` lists emulated pins, `emu <pin> <0-4095>` sets one, `emu <pin> off` releases it, `emu off` releases all and switches the simulation off. Limits: USB serial adds a few milliseconds, so use it for buttons, switches and slow sensors rather than fast signals; reports are capped at about 200 per second; Release builds never contain emulation.

### Upload methods (USB or remote)

**↥ Upload** (in 🧪 Upload & Test) asks how to deliver the firmware:

| Method        | Needs                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **USB cable** | Serial port             | Always works; required for the first install. If a USB upload fails, the upload window shows the error, a reminder that the port may be in use by another program (Serial Monitor, PuTTY, a Web Serial tab, another Microflow window), and a live check of the port: busy, free, missing, or open in Microflow's own monitor. The ESP8266 core's `upload.py` exits with success even when esptool fails, so Microflow checks its output. |
| **Over MQTT** | Board Device ID, broker | **No router ports**: the PC and the board only make outgoing connections to the broker, so it works across networks and through public brokers. The image is encrypted (ChaCha20) and signed (HMAC-SHA256 over a fresh board challenge). Others on the broker can't read it (it contains WiFi credentials), replay it, or push their own. The last chunk is committed only after the signature verifies. Lost packets are resent.        |
| **Over LAN**  | Board IP                | ArduinoOTA/espota with a per-project password. PC and board must share a network, and Windows Firewall must allow espota/python to accept the board's connection.                                                                                                                                                                                                                                                                        |

Remote methods need the board to already run firmware built with **Remote update** on. If a board does not answer an over-MQTT update, Microflow finds out why instead of guessing. It pings the board (newer firmware reports whether it supports remote update), reads the status the broker stored for it (offline, or never seen: wrong Device ID or broker), and, if its serial port is set and free, checks it over USB. The USB check catches a crash loop (and resets it), WiFi or MQTT problems, or a different board on the port. After a remote update the IDE pings the board until the new build answers.

The remote-update keys are created once per Microflow database (`data/microflow.sqlite`) and compiled into each firmware. They're never sent to the browser or shown in previews. **Back up the database**: if it's lost, boards can only be updated over USB again. Anyone with the database can update your boards.

### Verify the board

After a successful upload, Microflow checks the board automatically. You can also run **✓ Verify board** in the Device panel at any time, or **Ping** a board in **Devices**. The checklist stops at the first failure and explains it:

| Check                   | How                                                                                                                                                              | Typical failure hint                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Board answers over USB  | Sends `mf?` on the serial port at 115200; the firmware replies with an `MF:{…}` status line. DTR/RTS are held low, so the chip is not reset into the bootloader. | Port missing, or not Microflow firmware                             |
| Runs the uploaded build | Compares the build ID in that reply with the build just uploaded                                                                                                 | Old firmware still running                                          |
| WiFi connected          | Polls the board's `WiFi.status()`                                                                                                                                | SSID not found, wrong password                                      |
| MQTT connected (board)  | Polls the board's `mqtt.state()`                                                                                                                                 | Broker host unreachable from the board, bad MQTT credentials        |
| Broker round-trip       | The PC publishes a nonce to `microflow/<id>/ping` and waits for `<nonce> <build>` on `…/pong`                                                                    | The PC and the board use different brokers, or the board is offline |

Verification takes the serial port, so it disconnects the serial monitor first. Without a serial port it only pings the board, using the Device ID. If the Device ID is blank, it is learnt over USB, and you can keep it for tests with one click. The PC simulator answers pings as `sim`. Each run is logged under **Builds & uploads**.

### Firmware notes

- If WiFi is not connected, the firmware starts a new connection attempt after 10, 20 and 40 s, then every 60 s, without blocking the flow. An ESP32 can otherwise stay idle after one failed first attempt, e.g. when a router briefly refuses a board that was just reset. The board check waits up to 45 s for WiFi.
- Give every board its own Device ID (or leave it blank for the automatic chip-based one). Two boards with one ID also share an MQTT client ID and keep disconnecting each other; the upload window warns when the ID was seen on another board type.

- The main loop never calls `delay()`. MQTT reconnects every 5 s; the first attempt happens as soon as WiFi is up.
- WiFi credentials aren't rewritten to flash on every boot (`WiFi.persistent(false)`).
- An empty MQTT username is sent as none rather than `""`.
- The PubSubClient buffer is 512 bytes.
- Incoming topics are copied before dispatch, so nodes can publish from inside the MQTT callback safely.
- PubSubClient connection attempts can block while a broker is unreachable.
- USB upload needs physical hardware and correct drivers, and some boards need the boot button held.

## Validation

```powershell
npm test
```

Tests cover:

- Node semantics (host and firmware parity), config normalisation and board pin rules.
- Firmware generation details: telemetry, inject topics and escaping.
- SQLite migrations from the legacy schema, revisions, test storage, cascade deletes and device tracking.
- Host simulation, virtual pins, device mode and the test runner, all end-to-end against an in-process MQTT broker.

To also compile generated firmware with the real ESP8266 and ESP32 toolchains:

```powershell
$env:ARDUINO_CLI = "C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
npm run test:compile
```

Flashing hardware is not exercised by automated tests.

## Layout

| Path                | Purpose                                                               |
| ------------------- | --------------------------------------------------------------------- |
| `lib/nodes.js`      | Node types: editor fields, validation, host behaviour, C++ generation |
| `lib/boards.js`     | Board registry, pin rules, compile-size parsing                       |
| `lib/flow.js`       | Graph validation, board analysis, firmware generator                  |
| `lib/devices.js`    | Sensors, motors and displays behind the pin nodes               |
| `lib/statusfw.js`   | Status node: the status display, its lines and firmware               |
| `lib/runtime.js`    | Host simulator / device monitor                                       |
| `lib/testrunner.js` | MQTT test-case runner                                                 |
| `lib/store.js`      | SQLite schema migrations and queries                                  |
| `lib/serial.js`     | Local serial monitor                                                  |
| `lib/controlpanel.js` | Control panels: checks, live MQTT hub, ready-made panels (`examples/panels/`); the page is `public/control.html` with `public/control/` |
| `lib/doctorfw.js` | Board Doctor's firmware (`settings.doctor`): self-tests, pins, speed; the page is `public/diagnostic.html` with `public/diagnostic/` |
| `lib/pairtest.js` | Board Doctor's two-board check: wires between two boards and their speed (`tools/mfpair.js`, `POST /api/doctor/pair`) |
| `lib/directbus.js` | The link between a control panel without a broker and its phones (no MQTT) |
| `lib/phonedevice.js` | Phone as a device: publishes for phones on a panel's broker; the phone app is `public/phone.html` with `public/phone/` |
| `public/`           | Editor (`app.js`), panels (`panels.js`), serial and API helpers; `statusview.js` draws the Status display |
