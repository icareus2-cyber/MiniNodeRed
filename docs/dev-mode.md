# Dev mode: self-test and debugging on the ESP32-S3

Debug builds for ESP32-S3 boards with PSRAM (Freenove ESP32-S3 WROOM CAM, N8R8 and
N16R8) include **dev mode**. It adds machine-readable diagnostics to the board, and
[tools/mfdev.js](../tools/mfdev.js) drives them from the PC. Every command answers in
JSON, so a developer, a script or an AI agent (Claude Code) can run a
change → upload → check → fix loop without reading serial logs by eye.

Release builds and other boards are not changed. To build a debug build without dev
mode, set `devMode: false` in the build settings.

## What the firmware keeps

| What | Where | Command |
|---|---|---|
| Each node's calls, longest and average run time (µs, including the nodes it calls) | internal RAM | `dev nodes` |
| The last 2048 values that reached a node (time, node, first 25 bytes) | PSRAM (64 KB) | `dev trace [after]` |
| The node running at a crash or watchdog reset, and the uptime then | RTC memory (survives the reset) | `dev crash` |
| The crash's task, PC, backtrace and panic reason | core dump partition in flash | `dev crash` |
| FreeRTOS tasks: state, priority, stack never used, CPU % of one core | — | `dev tasks` |
| Internal heap and PSRAM: free, lowest, largest block, heap integrity | — | `dev heap` |
| Chip, revision, flash and PSRAM size, IDF version, ELF SHA-256, reset reason | — | `dev info` |

`dev selftest` checks the heap integrity, the free and largest internal heap, PSRAM
(a 64 KB write/read pattern), the flash size the build expects, the loop task's stack,
that `loop()` runs without long pauses, and the trace ring. These are "hard" checks:
they decide `ok`. It also reports the last reset reason, a stored core dump and Wi-Fi
as information only (`"hard": false`).

`dev clear` resets the statistics and the trace, and erases the stored core dump.
`dev panic yes` crashes the board on purpose, to check the crash report end to end.

After a crash the board says so at start-up:

```
Dev mode: the last reset was panic (crash) while node fmt ran after 42 s · dev crash shows where
```

The commands work wherever the test terminal works: USB serial, MQTT
`microflow/<id>/cmd` (replies are cut at 480 bytes there), and `POST /terminal` on the
board's web server (flows with Web nodes).

## The PC tool

```
node tools/mfdev.js ports                         serial ports; kind usb-serial-jtag = the S3's own USB
node tools/mfdev.js check COM3                    status + self-test + crash; exit code 1 if a check fails
node tools/mfdev.js check COM3,COM7,http://192.168.4.1   several boards at once
node tools/mfdev.js cmd COM3 dev tasks            any test terminal command (gpio, adc, send, emu, …)
node tools/mfdev.js crash COM3                    the last crash as function, file and line
node tools/mfdev.js trace COM3                    all values in the trace ring
node tools/mfdev.js watch COM3 --seconds 30       the serial log (stderr); panics decoded at the end
node tools/mfdev.js decode --elf x.elf 0x4200…    addresses to source lines
```

Each target is a serial port or a board's web address. Close Microflow's serial
monitor for that port first: only one program can open a port at a time.

**Source lines for crashes:** the tool decodes addresses with the ESP32 core's
`xtensa-…-addr2line` and the ELF that Microflow compiled
(`builds/<board>/out/microflow.ino.elf`). The board reports the SHA-256 of the ELF it
runs. The tool compares it with the file (`elfMatch`), so source lines from a newer
build are flagged instead of shown as fact. Use `--elf` to give another ELF.

## Several boards

Each board needs its own USB cable and port (or a web address). `check`, `cmd` and
`crash` run on all the listed boards in parallel. For a test across chips, for example
one board's output pin wired to another's input:

```
node tools/mfdev.js cmd COM3 gpio write 21 1
node tools/mfdev.js cmd COM7 gpio read 14
```

In the browser, Microflow's Web Serial monitor connects one board per tab.

## Debugger (JTAG)

The ESP32-S3's own USB port (shown as `usb-serial-jtag`, 303a:1001) also carries the
chip's built-in JTAG debugger, so no extra probe is needed. Arduino CLI drives it with
OpenOCD and GDB, which the ESP32 core installs:
`arduino-cli debug --fqbn <the board's FQBN> --port <port> builds/<board>/microflow`.
On the Freenove board this is the port marked USB, not the CH340 one marked COM.
This path has not been tried with Microflow's builds yet. Dev mode does not depend on
it: everything above works over any serial port.

## Testing a flow without a board

```
node tools/mftest.js my-flow.json                    simulates it and tries everything in it
node tools/mftest.js freenove-s3-two-board-chat      an example; two boards run together
node tools/mftest.js a.json b.json --tests own.json  two projects, and tests of your own
node tools/mftest.js a.json b.json --ports COM3,COM7 the same tests on the real boards
node tools/mftest.js --all                           every example
```

The tests come from the flow, as with 🧪 Auto test in Microflow; steps for tests of your
own are described at the top of `public/autotest.js`. `--json` prints JSON; the exit code
is 1 when a test fails. With `--ports` the boards must already run these flows (Debug
builds): each is asked first which program it runs, and its pins are checked (`pins`).
Pins are worked only on boards in Serial I/O mode.

## A loop for an AI agent

0. Change the flow, run `node tools/mftest.js <flow>`, and repair until it passes: no board
   needed. Then, with the boards:
1. Change the flow or the generator, then run `npm test`.
2. Upload a debug build from Microflow (or compile with Arduino CLI).
3. `node tools/mfdev.js check <port>`: read `ok`, the `failed` checks and `crashFrames`.
4. Reproduce with `cmd <port> send <node> <value>` or `emu`, then look at `dev nodes`
   (slow nodes) and `dev trace` (what each node received).
5. After a crash, `crash <port>` gives the function and line. Fix it, then `dev clear`.
