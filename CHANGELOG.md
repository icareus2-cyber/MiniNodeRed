# What changed

Newest first. Each update has a number that goes up by one with every commit, and the
commit's own code (`git show <code>` shows every line of it). The version (2.1.0) is the one
at the top right of the program.

Something broke? Find the last step that still worked. Not committed yet: put back the files
of the step after it, from the folder in its last column. Committed: that commit's code.
Say the number to Claude, for example "go back to 50.1" or "go back to 49".

## Update 52 · 2026-12-28

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 52.4 | 13:51 | **Upload from an Android phone**: a page made for the phone, `micrologiclink.com/mobile.html` (Start goes there on an Android phone): choose the board and a program, press Upload. USB by Chrome itself: CH340, CP2102, CH343 / CH9102 and the USB of an ESP32-S3 / C3. An iPhone cannot (it says so). Tried with an imitated chip only, not yet with a real phone and board | `_to_delete/before-step36` |
| 52.3 | 13:26 | The first page of micrologiclink.com shows **every time** someone comes, logged in or not, also from a saved address of the program. **Start** (now at the top) or the Enter key opens the program at once; a refresh inside the program stays there. News for the visitors: write it in `public/news.txt`, it shows above Start at once (page: after `deploy-site.bat`) | `_to_delete/before-step35` |
| 52.2 | 12:08 | The slide show comes first for someone who is logged in too (once each time the browser is opened), and Start goes straight in, without the old opening screen (after `deploy-site.bat`) | `_to_delete/before-step33` |
| 52.1 | 09:18 | **No login needed.** The first page of micrologiclink.com is a slide show of how to use it (10 pictures, 2 s each) with a **Start** button straight into the program. A visitor can now simulate (in their own browser), test and upload over USB. ✓ Compile waits in line while others compile. Fixed for visitors: parts missing at the left, an empty program in Upload & Test, a broker asked for a simple LED | `_to_delete/before-step32` |

## Update 51 · 2026-12-28 · `89ecddd`

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 51.2 | 08:46 | The logo has the grid of an oscilloscope behind the wave: three thin lines across, three down (the website shows it after `deploy-site.bat`) | `_to_delete/before-step31` |
| 51.1 | 08:41 | **PARTS** and **EXAMPLES** are back at the left, as before 50.7, and so is "Test all". The green icon bar stays away (its tools are under ☰) | `_to_delete/before-step30` |

## Update 50 · 2026-12-27 · `156af6a`

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 50.12 | 20:46 | The new logo on the introduction page and the manual of micrologiclink.com too (visible after `deploy-site.bat`) | `_to_delete/before-step29` |
| 50.11 | 20:41 | The logo again: the wave fills 90 % of the width, with a thicker line | `_to_delete/before-step28` |
| 50.10 | 20:40 | The logo again: round tops, nearer to a sine wave | `_to_delete/before-step27` |
| 50.9 | 20:39 | The logo again: the sine now runs 540° (from 270° up, down and up again) before it goes on as the P | `_to_delete/before-step26` |
| 50.8 | 20:34 | New logo (`public/favicon.svg`): a sine wave from 270° up to 90° that goes on as a P, for μP. In the browser tab, the top bar, the start and login pages, Control panels | `_to_delete/before-step25` |
| 50.7 | 20:20 | Both bars at the left are gone. **＋ Add part** (over the board) opens the parts; **☰** (top left) has Devices, history, broker board, Control panels, Board Doctor, Remote Installer and Settings; **Open** has the saved flows; your account is at the top right. The examples and "Test all" are put away (the files stay) | `_to_delete/before-step24` |
| 50.6 | 20:03 | **History** and **Tests** are gone from the second row. History is beside the open flow in Saved flows (▤); the automatic tests in 🧪 Test board do the testing | `_to_delete/before-step23` |
| 50.5 | 19:53 | One place to ask an AI: **✦ AI** in the toolbar. The Ask AI tab at the right is gone; right-click on a part at the left still offers questions for Copilot or Gemini | `_to_delete/before-step22` |
| 50.4 | 19:49 | The buttons of the second row say at once, under the mouse, what they do and where things go. **Export** asks the file name and the folder | `_to_delete/before-step21` |
| 50.3 | 19:23 | 🧪 Test board has one terminal: the Console row, "Serial monitor" and "Send a line" (the same again) are gone. A failed ✓ Compile shows its reason in a window | `_to_delete/before-step20` |
| 50.2 | 19:06 | This file: what changed, with a number for every step | (new file) |
| 50.1 | 18:58 | The green button at the far right is now **🧪 Test board**: USB connection, terminal and tests, without the "Board" (upload) and "Not connected" (inputs and outputs) boxes. Uploading is done in **🧪 Upload & Test** | `_to_delete/before-step19` |

## Update 49 · 2026-12-27 · `9955744`

- **Displays** (the board's own screen, I2C OLED / LCD, colour TFT): ⚙ Screen setup with
  position, size and colour; words in a text such as `{row 2}`, `{red}`, `{large}`, `{clear}`
  and `\n`; lines that move up or down. All of it: [docs/displays.md](docs/displays.md).
- Ticking Screen makes its box and wires by itself.
- I2C parts are looked for at start-up, and the page says what is wrong.
- C/C++ box: `onChange()`. A knob sends only when it changes.
- Upload: one progress bar; a board that does not answer can be replugged or reset, and the
  upload goes on. A pin that the board does not have is named.
- Upload & Test shows program and test side by side; colour buttons for messages.
- 13 rarely used boards removed (BW16, Pico, ESP32-CAM, ESP32-P4 ...).
- New: colour TFT, delay, watchdog, next steps, checks before a build.

## Earlier updates

| Update | Date | Commit | What |
| ---: | --- | --- | --- |
| 48 | 2026-12-26 | `c0c1276` | Publish micrologiclink.com through the new "microflow2" Cloudflare tunnel |
| 47 | 2026-12-24 | `c510c19` | The board makes the program: parts choose what controls them |
| 46 | 2026-12-23 | `ef1085b` | Examples #77 and #78: two-board chat over ESP-NOW and Bluetooth; Test board tweaks |
| 45 | 2026-12-23 | `c7714cb` | MQTT: remove HiveMQ Cloud (its free plan ends 2026-12-31) |
| 44 | 2026-12-23 | `10e9250` | Every upload asks for its board; Test board always shows its sides; no start page |
| 43 | 2026-12-22 | `448ff4d` | Test board: port list for each board, MQTT test, waits for busy boards |
| 42 | 2026-12-22 | `ae38783` | One chip per project, Test board page, auto test, With Simulate, Stop |
| 41 | 2026-12-22 | `9c1fbf2` | Example #76: two Freenove ESP32-S3 boards, terminal chat over MQTT |
| 40 | 2026-12-22 | `c65cfe1` | v2.1.0: version and update date, licence (all rights reserved, Maxtron USA), manual updated |
| 39 | 2026-12-22 | `69b4ecd` | Tests: stand-in Arduino files brought up to date; Remote Installer and serial tests run on Linux too |
| 38 | 2026-12-22 | `6427139` | Uploads from another computer, Reboot button, relays take only a clear on or off |
| 37 | 2026-12-20 | `90df236` | Verify board grey until uploaded; phone-control flows need PWA set up before upload; Test this board button in the board map; PRODUCTS filtered by chip; broker drop-down |
| 36 | 2026-12-20 | `69375e7` | FYSETC E4 board and product card; AI assistant window (own API key, edits the flow, one undo step) |
| 35 | 2026-12-20 | `2309e53` | Start page (build from modules or a ready-made board), phone panel, control panels and other pending work |
| 34 | 2026-12-14 | `75fb86f` | Start script: restart the server after a crash |
| 33 | 2026-12-14 | `335d5b5` | Board Doctor: two-board wire check, 30-pin ESP32-C3, clearer upload state |
| 32 | 2026-12-11 | `a68b31e` | Control panels: operator program (.exe) and a lifting platform |
| 31 | 2026-12-11 | `dd4b309` | Control panels: I/O pins and a pin diagram for the machine examples |
| 30 | 2026-12-11 | `28b9ec1` | Control panels: four machine examples that run without a board |
| 29 | 2026-12-10 | `36a5975` | Board Doctor: find the bad pin, live levels and volts, S3 N8R8 / N16R8 |
| 28 | 2026-12-10 | `7fb3747` | Board Doctor: test program for ESP32-S3 boards |
| 27 | 2026-12-09 | `af1f3ba` | Phone as a device: camera, GPS and Bluetooth for control panels |
| 26 | 2026-12-09 | `12b8ede` | Control panels: operator screens for boards over MQTT |
| 25 | 2026-12-09 | `cec042b` | Example #67: space the flow rows so the simulator's input switches show |
| 24 | 2026-12-08 | `bba4af1` | Phone QR by board IP, hardware checks, picture speed test, flash size check |
| 23 | 2026-12-07 | `f5718f6` | Phone camera pictures over the cloud, and Device IDs kept across setups |
| 22 | 2026-12-05 | `8199c2d` | Product #67: Freenove ESP32-S3 WROOM CAM, 4 inputs, 4 outputs, camera |
| 21 | 2026-12-05 | `b64108e` | PWA button: reuse a relay's Output pin node after the flow was saved |
| 20 | 2026-12-05 | `e88b8ba` | Phone pairing: each QR code works on the first phone that opens it |
| 19 | 2026-12-05 | `f4aad38` | Relays keep their state through updates and power cuts (At restart) |
| 18 | 2026-12-05 | `f881ada` | Security popup: the board's phones, plain-http key, USB cable, lost phones |
| 17 | 2026-12-05 | `443e5a4` | PWA button: one access key and QR code per phone |
| 16 | 2026-12-05 | `5d7edff` | PWA button: the QR code is the board's key |
| 15 | 2026-12-05 | `baecb18` | 8-channel relay product, Device IDs per account, Security button |
| 14 | 2026-12-05 | `de430ef` | PWA button: local mode on the home WiFi, no internet needed |
| 13 | 2026-12-05 | `95a298c` | Products, palette search, PWA phone control button |
| 12 | 2026-12-05 | `9f0d271` | Phone panel, MQTT over TLS, starter examples, operation manual, Node 22 |
| 11 | 2026-12-04 | `1d55cb7` | Add SD card part, browser files (Open), I2C pins in Chip info, board fixes |
| 10 | 2026-12-04 | `e7ce40c` | I2C scan, second I2C bus, C3 native USB serial, Chip info button |
| 9 | 2026-12-03 | `71aee58` | Examples follow the board; New flow, Export names, ADC slider, upload port |
| 8 | 2026-12-03 | `c220f19` | USB upload without a broker: compiler check and upload window |
| 7 | 2026-12-03 | `349097f` | C/C++ nodes: simulator, onError(), template fixes, Cancel, line numbers |
| 6 | 2026-12-03 | `62282ef` | Undo for every edit, large projects, node placement, tooltips, dependencies |
| 5 | 2026-12-03 | `b7a4dbf` | Security: host names, simulated pages, login lock, C/C++ file access |
| 4 | 2026-12-03 | `47f29b6` | Parts tab rework, C/C++ checks and templates, serial terminal on pins |
| 3 | 2026-12-02 | `700b9db` | Camera clock on WiFi, examples #53-#55, palette RADIO group, Test window fixes |
| 2 | 2026-12-01 | `3744ab8` | Add MQTT loopback examples, Upload all chips, and upload/build fixes |
| 1 | 2026-11-18 | `de5cd1b` | Initial commit: MiniNodeRed |
