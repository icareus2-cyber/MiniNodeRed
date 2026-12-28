# Microflow (MiniNodeRed)

Visual flow editor that generates Arduino firmware for ESP32 / ESP8266
boards, and runs flows on Linux boards (Luckfox) and in a PC simulator.

- Tests: `npm test` (unit). Compile tests: set `ARDUINO_CLI` to Arduino CLI's path and
  run `npm run test:compile`.
- Version: when a release changes what users see, raise it with the update date in `package.json`,
  `package-lock.json`, `public/index.html`, `site/worker.js`, `site/assets/manual/index.html` and `README.md`
  (`test/version.test.js` checks they agree). The manual and home page go live with `deploy-site.bat`.
- Firmware generator: `lib/flow.js` (`build()`), with one `lib/*fw.js` module per feature.
- Examples have fixed numbers (shown as green #N): a new one needs the next free number in
  `examples/numbers.json` (board designs as `"parts/<name>"`); never renumber existing ones.

## C/C++ in examples

Keep example code short: use the ready-made functions of `lib/codelib.js` (every(), startTimer(),
pingNext(), machineDevice() …; one source for the board and the simulator) instead of writing them
out. Something that a second example needs too belongs in that library, with its help text.

## Direction

Read `docs/direction-notes.md` (Cantonese) before planning new features: what Microflow is for, what the user has
decided, what is only suggested or not verified, and lessons from real boards. Keep it up to date.

## A change is for the whole system

Microflow is a development system, not one program. Before adding, changing or removing something, look at every
board, part, node and mode (simulator, Debug, Release, 🧪 Upload & Test) it could concern, and do them together. Never
make it work only for the example or board the user happens to be testing. The board and the simulator must give the
same result.

## What changed (CHANGELOG.md)

The user uses it to see which step to go back to, so it is written before the commit, as soon as
a change is in the folder. Each change is a step in the top update ("not committed yet"): 50.1,
50.2 …, with the time, what the user notices, and the folder in `_to_delete/` that holds the
changed files as they were before it (always make that copy first). No update open: start one,
its number one higher than `git rev-list --count HEAD`. After a commit, the next change replaces
"not committed yet" with that commit's code.

## The editor's screen

PARTS and EXAMPLES are the column at the left. The green icon bar that stood beside it is gone:
**☰** at the top left has its tools (`public/moremenu.js`), **Open** has the saved flows. Do not
bring that bar back, or remove or add panels, buttons and bars, unless the user asks.

## Visitors without an account

micrologiclink.com needs no login: `site/worker.js` shows the slide show (`site/assets/guide/`,
screenshots: take them again when the screen changes) every time, and Start opens `/?guest` (logged in: `/?app`; never link to `/` from
inside the program). News for visitors: `public/news.txt`. Everything a
visitor does must work without an account, so try each change as a guest too (a server with one
user, then `/?guest`). Their flows are in their browser (`public/guest.js`), and so is their
simulator: `/simbundle.js` is `lib/simgroup.js` and what it requires, bundled by the server
(`lib/simbundle.js`); a new Node module there needs a stand-in in its SHIM. Compiles take turns
(`lib/compileline.js`). Upload from an Android phone is a page of its own, `public/mobile.html`
with `public/webusb.js` (USB chips over WebUSB): keep it to choosing and uploading.

## Displays

`docs/displays.md`: the words a text may hold (`{row 1}`, `{yellow}`, `\n` …), lines that move up, and which files do it.
The same for the board's own screen, I2C OLEDs, character LCDs and colour TFTs: change all of them, the simulator
(`public/lcdtext.js`) and that page together.

## C/C++ box

`onChange()` runs when an input has a new value, `onMessage()` for every value; a box uses one of the two (saved as
`trigger` with the same code section). Pin inputs start with `onChange()`. Events (inject, MQTT) need `onMessage()`:
the same value again is a new event.

## Sibling project: Remote Installer

`C:\Projects\remote-installer` (Python / Tkinter desktop app, no git, no tests) looks after Linux boards. Its
Luckfox > Microflow sub-tab (`luckfox_ui.py`, commands in `luckfox.py`) checks and restarts Microflow's runtime
(service `microflow`, port 1880). The two open each other with links (`public/remoteinstaller.js` here,
`parse_launch_url` in its `app.py`). Keep the service name, port and link parameters in step on both sides.
After changing it, check with `python -c "import py_compile,glob;[py_compile.compile(f,doraise=True) for f in glob.glob('*.py')]"`
in its folder; its `dist\RemoteInstaller.exe` changes only after `build.ps1`.

## Sibling project: AOI PCB

`C:\Projects\AOI_PCB` (Node web app, `npm test`) inspects PCBs with up to 24 camera boards running the
example `examples/esp32s3-eth-aoi-camera.json` (copy in its `firmware/`). It relies on the board's Web in
`POST /api/snap` (0 then 1 takes a picture, answered once taken) and `GET /camera/cam.png`; keep those
working, and update its copy of the flow when the example changes.

## Testing a flow by yourself

`node tools/mftest.js <flow.json or example name> [partner.json] [--tests own.json] [--json]` simulates a flow
(two boards together) and tries every command, message, pin and timer; exit code 1 when something fails. After
changing a flow, an example or a node: run it, repair, run it again. `--all` runs every example; `--ports COM3,COM7`
runs the same tests on boards that already have the program. See `docs/dev-mode.md`.

After changing how boxes come, go or are wired (`public/peripherals.js`, `chipuses.js`, `nextstep.js`, `extras.js`,
delete, undo), run `tools/walktest.py`: it repeats a user's steps in random order in a browser and checks the result.

## Debugging on real hardware (ESP32-S3 with PSRAM)

Debug builds for the Freenove ESP32-S3 WROOM CAM boards include dev mode
(`lib/devfw.js`). Drive it with `node tools/mfdev.js`, which prints JSON and exits 1 when
a check fails:

- `node tools/mfdev.js ports` lists the boards.
- `node tools/mfdev.js check <port>` runs the status, self-test and last crash. Crashes are
  decoded to source lines.
- `node tools/mfdev.js cmd <port> dev nodes|dev trace|dev tasks|dev heap` shows timings,
  the values nodes received, tasks and memory.

See `docs/dev-mode.md`. Close Microflow's serial monitor for a port before using it.
Ask the user before uploading firmware to their board.
