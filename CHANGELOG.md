# What changed

Newest first. Each update has a number that goes up by one with every commit, and the
commit's own code (`git show <code>` shows every line of it). The version (2.1.0) is the one
at the top right of the program.

Something broke? Find the last step that still worked. Not committed yet: put back the files
of the step after it, from the folder in its last column. Committed: that commit's code.
Say the number to Claude, for example "go back to 50.1" or "go back to 49".

## Update 56 · 2026-12-31 · not committed yet

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 56.11 | 15:42 (31 Dec) | **📢 Announcements**: the leader speaks (turned into text) or types, reads it over and sends it; every phone shows it large until OK is pressed, then as a line above the map. May carry the meeting place. The leader sees who has read it and can take it back. Tested with imitated speech recognition only. **Needs a restart.** (`lib/trips.js`, `public/tripnotes.js`, `public/trip.html`) | `_to_delete/before-step103` |
| 56.10 | 15:38 (31 Dec) | **The person whose name is pressed comes on top of the map**: dot with a ring, route thicker, the others pale; press again for all. (`public/trip.js`) | `_to_delete/before-step102` |
| 56.9 | 15:38 (31 Dec) | **📷 Photos opens an album** with everybody's pictures, take one or choose from the phone, ◀ ▶, Save; a number on the button says how many are new. A person who follows chooses: whole group or leader only. **Needs a restart.** (`lib/trips.js`, `public/trip.html`, `public/trip.js`) | `_to_delete/before-step102` |
| 56.8 | 15:22 (31 Dec) | **Back in the tour after a call or another app**: connected again at once; when Android had shut the page, it goes on by itself (within 12 hours, same choice about the position) without Start. Refresh the page is enough. (`public/trip.js`) | `_to_delete/before-step101` |
| 56.7 | 15:14 (31 Dec) | **A larger map on the phones of a tour**: four smaller buttons in one row, Go there (navigation) among them. The first one says how it is: Not shared, Locating… or Sharing. Refresh the page is enough. (`public/trip.html`, `public/trip.js`) | `_to_delete/before-step100` |
| 56.6 | 14:47 (31 Dec) | **The dots on the map of a tour or trip are a quarter of the area** (half as wide); the picture marks are smaller too. Refresh the page is enough. (`public/trip.html`, `public/trip.js`) | `_to_delete/before-step99` |
| 56.5 | 13:58 (31 Dec) | **🚩 Follow the leader is the eleventh ready-made phone design** (◀ ▶ under the phone): Save, or the yellow button on the right, makes the tour and shows its two QR codes. Refresh the page is enough. (`public/control/phonedesigns.js`, `public/control/phones.js`) | `_to_delete/before-step98` |
| 56.4 | 13:45 (31 Dec) | **🚩 Tour group: follow the leader** (Control panel → ＋ New, or ☰ → Tours and road trips): the leader's phone sends its position, up to 100 people follow it and talk with the leader; they do not see each other. The road trip of 56.1 is the second choice there. **Needs a restart.** (`lib/trips.js`, `public/trip.js`, `public/trips.js`) | `_to_delete/before-step97` |
| 56.3 | 13:45 (31 Dec) | **🖥 Computer / 📱 Phone turns every panel on the spot**, old ones drawn for a computer too; no copy is made any more. Each screen keeps its own drawing and Save keeps both (needs a restart). (`public/control/control.js`, `lib/controlpanel.js`) | `_to_delete/before-step97` |
| 56.2 | 13:31 (31 Dec) | **📱 Phone after 🖥 Computer works again**, also after Save or a reload: each screen keeps its own drawing (in this browser), and a saved ready-made design is recognised. Refresh the page is enough. (`public/control/control.js`) | `_to_delete/before-step96` |
| 56.1 | 13:04 (31 Dec) | **🚗 Road trips: phones only, no board** (☰ → Road trips). One QR code for several people; each phone sees the others on a map with route and pictures, voice messages (Hold to talk), a live call, and may let the others take a picture with it. Tested with three imitated phones, not on real ones. **Needs a restart.** (`lib/trips.js`, `public/trips.html`, `public/trip.html`, `public/tripcall.js`) | `_to_delete/before-step95` |

## Update 55 · 2026-12-31 · `3c95e57`

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 55.1 | 09:09 (31 Dec) | **A sixth kind of connection in the help: a board with its own SIM card** (LILYGO T-SIM7670G S3, 4G and GPS, for a car): card, moving picture, what to mind, and a row in the comparison. Marked “Not ready yet”: Microflow cannot make its program yet. Refresh the page is enough. (`public/help/ways.js`, `public/help/help.js`) | `_to_delete/before-step94` |

## Update 54 · 2026-12-30 · `c4782e6`

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 54.14 | 20:51 (30 Dec) | **The active phone starts the connection with the ESP32**: **Connect the ESP32** makes the passive phone look for the board, or show one big button to press (Chrome needs that press there); **Allow** takes the place of Button 1 on the TTGO. Compiled for the TTGO, tested with imitated phones and board. **Needs a restart, and Make the program + Upload again.** (`lib/panelpins.js`, `lib/panelphones.js`, `server.js`, `public/control/phones.js`) | `_to_delete/before-step93` |
| 54.13 | 20:41 (30 Dec) | **A new phone is allowed on the TTGO itself**: after 🔵 Connect the board the display asks for Button 1 (GPIO 0), once for each phone; the TTGO remembers it. **The board is found again without the list** when the page is opened, if Chrome’s setting `#enable-web-bluetooth-new-permissions-backend` is on (off by default); without it, Connect the board as before. Compiled for the TTGO, tested with an imitated one. **Needs a restart, and Make the program + Upload again.** (`lib/panelpins.js`, `public/control/boardlink.js`, `board.js`, `phones.js`) | `_to_delete/before-step92` |
| 54.12 | 20:31 (30 Dec) | **The TTGO shows the pin**: GPIO 13 and ON or OFF, or PWM 58%, the name under it, the number of orders; the passive phone shows the same in big letters and the active phone in its test line. **Gyroscope**: a press on the active phone sends its own angles X Y Z, or those of the passive phone, to the display five times a second, and the ESP32 answers what it shows. Compiled for the TTGO; tested with imitated phones and board. **Needs a restart, and Make the program + Upload again.** (`lib/panelpins.js`, `lib/panelphones.js`, `public/control/phones.js`, `boardlink.js`) | `_to_delete/before-step91` |
| 54.11 | 19:30 (30 Dec) | **Phone links 手機連接管理** (☰ → Phone links, or Two phones → Manage all phones; `/phonelinks`): every pair of phones, whether it is connected now, the number of each phone, since when, last used, the data it used today, in 30 days and in all (sent, received, camera), and delete for one phone or the pair. Data counts from this version on. **Needs a restart.** (`public/phonelinks.html`, `phonelinks.js`, `lib/panelphones.js`, `server.js`, `public/topbar.js`) | `_to_delete/before-step89` |
| 54.10 | 19:21 (30 Dec) | The two phones are now called **Active phone 主動手機** (controls) and **Passive phone 被動手機** (beside the ESP32); phones already linked stay linked. **The TTGO T-Display shows the link**: Waiting or CONNECTED, the last order and how many there were. Compiled for the TTGO (91 % of its program space), not yet tried on a real one. **Needs a restart**, then Make the program again. (`lib/panelpins.js`, `lib/panelphones.js`, `public/control/phones.js`) | `_to_delete/before-step88` |
| 54.9 | 19:14 (30 Dec) | **Reference numbers for the phone connections** (482-913): the **№** button on a linked phone shows its own, Two phones shows both, and **№ All connections** lists every linked phone with its panel, whether it is here now and since when. A number only names a connection and opens nothing. Locking a phone’s cookie by its number is planned, not made (still testing). **Needs a restart.** (`lib/panelphones.js`, `server.js`, `public/control/phones.js`) | `_to_delete/before-step87` |
| 54.8 | 19:04 (30 Dec) | **Switches and sliders latch** on the linked phones without an ESP32: they stay where they were put, on both phones and after opening the page again (until the server restarts); All off and All on work them too. With an ESP32 the board says how they are. **Needs a restart.** (`lib/panelphones.js`, `server.js`, `public/control/board.js`, `phones.js`) | `_to_delete/before-step86` |
| 54.7 | 18:34 (30 Dec) | **Save always shows two QR codes.** For a phone that is linked already, the code opens the panel again on that phone; **New code for another phone** replaces it. (`public/control/phones.js`, `control.css`) | `_to_delete/before-step85` |
| 54.6 | 18:31 (30 Dec) | **Save** (and Ctrl+S) on a panel without changes also shows the two addresses, or says that both phones are linked. (`public/control/control.js`, `phones.js`) | `_to_delete/before-step84` |
| 54.5 | 18:24 (30 Dec) | **Save** shows the two addresses and QR codes every time until both phones are linked (it did so only the first time). (`public/control/phones.js`) | `_to_delete/before-step83` |
| 54.4 | 18:18 (30 Dec) | **Two phones, step one without an ESP32.** The two phones are no longer the same: the one you carry has the panel, the one at home receives. **Test**, or any button of the panel, makes a big number on the phone at home go up, with what was pressed, and the number comes back with its time; such a press never reaches a board later. Both say at once that they are connected. The phone you carry also sees the **camera** of the phone at home (up to 5 pictures a second, only while it looks) and its **place** on a map, once allowed on that phone; nothing of it is kept. Also fixed: writing to a phone that was just put out could stop the server. **Needs a restart.** (`lib/panelphones.js`, `server.js`, `public/control/phones.js`) | `_to_delete/before-step82` |
| 54.3 | 17:27 (30 Dec) | **Two phones for a control panel.** The first Save shows two addresses with QR codes (later: **🔗 Two phones**): one for the phone at home beside the board, one for the phone you carry. An address works once, within 24 hours, after **Yes, use this phone**; the phone then stays linked by a cookie that opens this panel only, without a login. **Link another phone instead** puts the old one out at once. Orders go server → phone at home → Bluetooth → ESP32, and the answer comes back; a held button goes off when the other phone is silent. Tested with imitated phones and board. **Needs a restart.** (`lib/panelphones.js`, `lib/auth.js`, `server.js`, `public/control/phones.js`, `test/panelphones.test.js`) | `_to_delete/before-step80` |
| 54.2 | 08:04 (30 Dec) | **A panel makes the board’s program: no program to write.** In Design, **Board and pins**: the board, **Choose the pins for me**, or per widget **Connected to**: GPIO on/off, on while held, half a second, PWM, servo, input, analog input, DS18B20. **Make the program** makes the flow to upload, **Source code** shows it. In Run, **Connect the board** works it by Bluetooth (Chrome, Android or a computer), with a key of the panel; held buttons go off when the phone is gone 2 s. Tested with an imitated phone and board, and compiled for TTGO and ESP32-S3 (not with DS18B20); not yet on a real board. **Needs a restart.** (`lib/panelpins.js`, `public/control/board.js`, `boardlink.js`, `test/panelpins.test.js`) | `_to_delete/before-step79` |
| 54.1 | 06:52 (30 Dec) | **Five ready-made designs for a computer screen**, with the same **◀ ▶** under the panel: smart home with the doorbell camera, front door, four cameras with an alarm, energy, machine. They have the rounded look of the phone panels (⚙ Panel settings → Look of the widgets: Classic or Rounded cards; older panels stay classic). 📱 Phone on an untouched design shows the phone design of the same kind. A lit lamp has a coloured edge. **Needs a restart** of the server, or the rounded look is not saved. (`lib/controlpanel.js`, `public/control/phonedesigns.js`, `control.js`, `control.css`) | `_to_delete/before-step78` |

## Update 53 · 2026-12-29 · `1e1b618`

| Step | Time | What | The files before it |
| --- | --- | --- | --- |
| 53.40 | 20:11 (29 Dec) | **Ten ready-made phone designs** with **◀ ▶** under the phone in Design: smart home, garage door, camera, robot remote, thermostat, energy, water tank, machine, garden, sensors. Stop at one and change it like any panel; what you drew yourself is kept as “Your own” before the first. On a phone panel the widgets are now rounded cards, square buttons are round, and letters are light on a dark background. A lamp without news from the board says so, not “Closed”. (`public/control/phonedesigns.js`, `control.js`, `control.css`) | `_to_delete/before-step76` (and `before-step77`: `control.html`, `app.js`) |
| 53.39 | 19:53 (29 Dec) | **Control panels for a phone**: **🖥 Computer / 📱 Phone** in the top line of Design, and two empty panels under ＋ New. Phone is a standing rectangle (400 × 720) drawn as a phone; a widget you click goes under the last one, and the panel grows longer (it scrolls). A panel too wide for a phone gets a phone copy with the widgets under each other; the first one stays. In Run on a phone the buttons take one line. (`public/control/control.js`, `control.css`, `test/panelscreen.test.js`) | `_to_delete/before-step75` |
| 53.38 | 19:21 (29 Dec) | **☰ on every page**: Remote control, Control panels, Pin diagram, Board Doctor, Help and the phone upload page have the same top line as the editor (☰, logo, 30 px high), with the same menu; the page’s own buttons stand on the line under it (52 px on all pages). A choice goes to the window of that page when it is open; Devices, Settings … open in the editor. Not in the floating help and not on a phone that is a remote. (`public/topbar.js`, `test/topbar.test.js`) | `_to_delete/before-step74` |
| 53.37 | 18:50 (29 Dec) | The help is now about **installing** first: **Install, step by step** for six things (door #85, #81; robot #79, #80, #83; camera only). What you need, each step with a picture, the wiring, and what you should see before going on; ticks are remembered. A real door comes only after its own key. The cards lead to it. How to use each page stands after it (`public/help/install.js`, `public/help/in-*.png`) | `_to_delete/before-step73` |
| 53.36 | 18:29 (29 Dec) | **? Help** opens at its start, not at the part of the tab in the middle; still open on the way to another tab, it shows that tab. A click on a kind of connection goes to the start of its explanation, and **↑ Choose another** goes back to the cards | `_to_delete/before-step72` |
| 53.35 | 18:22 (29 Dec) | The Chinese of the help is now standard written Chinese (traditional characters) throughout, no spoken Cantonese; a test keeps it so | `_to_delete/before-step71` |
| 53.34 | 18:19 (29 Dec) | The same cards: blue dots for Bluetooth, and a + where the phone and the ESP32 stand side by side | `_to_delete/before-step70` |
| 53.33 | 18:19 (29 Dec) | Help, “Which connection do you need?”: the small pictures on the cards show the green server too wherever the connection goes through it | `_to_delete/before-step69` |
| 53.32 | 17:35 (29 Dec) | **Phone to phone, with an ESP32 behind it.** Garage door page: a choice between WiFi · MQTT (#81) and **Bluetooth, by the phone** (new example **#85**: the door of #81 with the same key, plus two outputs on GPIO 25 and 26; the board needs no WiFi). **Phones** page: a phone with an ESP32 shows its outputs and inputs, to switch from there. In the help, “Phone to phone, anywhere” has the ESP32 by Bluetooth in its picture and took in “that move”: five kinds. Not yet tried on a real board | `_to_delete/before-step68` |
| 53.31 | 17:09 (29 Dec) | **? Help** begins with **Which connection do you need?**: six kinds of phone connection as cards; a click shows a moving picture of how it works, its steps, whether it has GPIO, what it is good for, and a button that opens the page. Phone to phone at home (the ESP32 as server) is in it as “Not ready yet”. New button **⛶** makes the floating help as large as the window (`public/help/ways.js`) | `_to_delete/before-step67` |
| 53.30 | 14:26 (29 Dec) | New part **E-paper** (PARTS → DISPLAYS): WeAct Studio 2.9 and 2.13 inch, black / white / red and black / white (SSD1680, SPI), with example **#84**. The program goes on during a refresh; Simulate shows it as paper. Simulate also shows at once what C/C++ writes on a display in setup(). Tried with an imitated display chip, not yet on a real one. Needs a restart of Microflow | `_to_delete/before-step66` |
| 53.29 | 12:18 (29 Dec) | **? Help** floats above the page, so that a step can be read and tried at the same time: drag its bar, pull its corner, fold it up, or open it in a tab of its own. It stays open on the next tab and shows that tab's part; a QR code or settings window stands beside it | `_to_delete/before-step65` |
| 53.28 | 11:26 (29 Dec) | **? Help** at the far right of Remote control and of the control panels: a page with numbered pictures of every tab, how to set each one up, and what to do when something does not work. In English and Chinese, with a search field (`/help.html`; the texts are in `public/help/help.js`) | `_to_delete/before-step64` |
| 53.27 | 11:11 (29 Dec) | **Remote control**: one page (☰ → Remote control, `/robot.html`) with a tab for each: Robot, Garage door, **Direct**, Phones, **More screens** (the control panels). **📱 Use on a phone** shows a QR code that opens the same screen on any phone as a remote, with large buttons. New example **#83**: the TTGO serves its own remote control on your WiFi, without a server, broker or login; a Display's boot text `{address}` shows the board's IP address. Needs a restart of Microflow | `_to_delete/before-step63` |
| 53.26 | 10:30 (29 Dec) | Program: **Tidy both sides** puts the boxes close together (each column right after the one before it, rows 14 px apart). New above the flow: **⤢ See all** shows the whole program at once, **−** and **＋** make it smaller or larger, a click on the percentage goes back to 100 % | `_to_delete/before-step62` |
| 53.25 | 10:13 (29 Dec) | Program: a box with a long title grows to the right (up to 260 px, as far as the next box leaves room) rather than down, so it stays low. The red **!** stands first in the title. **Tidy both sides** puts the columns a little further apart | `_to_delete/before-step61` |
| 53.24 | 08:06 (29 Dec) | New board **LILYGO T-ETH-Lite S3** (Ethernet W5500, TF card) with its **Camera Shield** (OV5640 / OV2640, IR-CUT filter on GPIO 46), pins from LILYGO's schematics, and example **#82**: the camera's web page over Ethernet. The board has no USB socket: upload with a USB-serial adapter. Compiled, not yet tried on a real board. Needs a restart of Microflow | `_to_delete/before-step60` |
| 53.23 | 07:50 (29 Dec) | New **Phones** page (☰ → Phones, `/phones.html`): phone to phone, without the driving; adding and removing phones moved there from the Robot page. On it, **＋ Garage door** with the new example **#81** (TTGO, WiFi and MQTT): open/close with a second press, door sensor, 5 s buzzer with Cancel, a key of your own, a list of what happened, and the picture of an old phone beside it | `_to_delete/before-step59` |
| 53.22 | 07:13 (29 Dec) | Robot page: says which phone has the ESP32 (one ESP32 takes one phone at a time). Under **QR code for the phone**, a tick sets whether a phone connects to an ESP32 by Bluetooth, also for a phone that was added before | `_to_delete/before-step58` |
| 53.21 | 21:03 | Robot page: typing a phone's name no longer drives. The arrow keys, W A S D and space belong to the text while the cursor is in a text field (before, those letters could not even be typed) | `_to_delete/before-step57` |
| 53.20 | 20:51 | Robot page: **several phones** at the same time (at most 6). Each has a card with its picture, battery and whether it is connected; a click puts it on the large picture. **＋ Add** makes a QR code for a new phone, with or without an ESP32 by Bluetooth. Moving pictures of several phones run at once. Vibrate and Say hello stand under the picture now | `_to_delete/before-step56` |
| 53.19 | 20:18 | Robot page: **Keep going**: one press drives until the next press or STOP (off each time the page opens; another window, a closed page or a lost link still stops it, and it does not start again by itself). The phone's page for the robot has **one button**, ▶ Start and connect the robot: it opens the Bluetooth list and starts camera and position; the settings are folded away. With WiFi · MQTT its link leaves Bluetooth out | `_to_delete/before-step55` |
| 53.18 | 20:03 | Robot page: a drive button that cannot be sent turns red and the reason stands right under the buttons (phone or ESP32 not connected); after a short tap it says that the button must be held down. The red message at the top stays in view while scrolling | `_to_delete/before-step54` |
| 53.17 | 19:59 | Robot page: **STOP** lights up (white with a red edge) when it is pressed, also by the space key, and a red message says so when the order could not be sent | `_to_delete/before-step53` |
| 53.16 | 19:42 | Robot page: the GPIO number beside every output and input, the four motor pins with their percentage and expected voltage, and a list **What the board did** to scroll back through (time, pin, ON / OFF), from what the board itself reports | `_to_delete/before-step52` |
| 53.15 | 19:27 | Robot page and phone page: after a restart of Microflow both connect again by themselves (before, they gave up and every camera button did nothing until both pages were loaded again). Without the phone, the camera buttons say so at once | `_to_delete/before-step51` |
| 53.14 | 19:22 | The red bar at the bottom that says Microflow must be restarted now also comes when the page was already open (looked up every 30 s and when you come back to it; before, only when the page was loaded). It names the two .bat files | `_to_delete/before-step50` |
| 53.13 | 19:11 | Robot page: **Take a picture** during moving pictures also works when the phone still has its old page open: this page stops the moving ones itself and asks until the picture is here. Below the picture it says ● Moving, Taking a picture… or 📷 Picture of (time) | `_to_delete/before-step49` |
| 53.12 | 18:41 | Robot page: **Take a picture** works during moving pictures too: they stop, and one sharper picture stays on the screen. While they move, their button says **■ Stop moving pictures**. The phone's page must be loaded again | `_to_delete/before-step48` |
| 53.11 | 17:32 | Example **#80**: the robot of #79 over WiFi and MQTT, without Bluetooth and without a phone. On the Robot page, choose **WiFi · MQTT** or **Bluetooth, by the phone**. Boards with MQTT: after a lost broker the program runs on for 1 s before it tries again, so that motors have stopped (needs a restart of Microflow and a new upload). Tried with an imitated board only | `_to_delete/before-step47` |
| 53.10 | 17:13 | Robot page: a first picture comes by itself when the phone connects, and the black field says to press **Moving pictures** | `_to_delete/before-step46` |
| 53.9 | 17:08 | Robot page: the button **QR code for the phone** always shows the QR code (before, it could close it again), and says why when there is none, for example not logged in | `_to_delete/before-step45` |
| 53.8 | 17:01 | A board with a Release build (every upload from a phone is one) no longer fills the terminal with “unknown command 'mf?'”: it says once, in plain words, what the board runs | `_to_delete/before-step44` |
| 53.7 | 16:41 | ↥ Upload of the robot program (#79) no longer stops with “Set up phone control first”: a program with its own Bluetooth phone needs no WiFi and no MQTT. **With Simulate** starts unticked for it, so its real pins and buttons work | `_to_delete/before-step43` |
| 53.6 | 16:17 | New page **Robot** (`/robot.html`, ☰ → Robot): drive a phone with an ESP32 from the computer. Drive buttons and arrow keys with speed, moving pictures (about 5 a second), the position on a map, torch, 2 outputs, 2 buttons and the supply voltage back. Board program: example #79 for the TTGO, which stops the motors by itself after half a second without orders. Tried with an imitated phone and board only | `_to_delete/before-step42` |
| 53.5 | 15:57 | Upload from a phone **works on a real one** (TTGO T-Display with CP2104, 15:56, with 53.4). A board allowed before is used at once, without the list; the first time, large words say what to tap in the list | `_to_delete/before-step41` |
| 53.4 | 15:23 | Upload from a phone: one bar from left to right; the board is opened at once after it is chosen, and no step waits for ever (the phone stopped before the compile) | `_to_delete/before-step40` |
| 53.3 | 15:04 | Upload from a phone: the message says that the phone found nothing on USB, not that no board was chosen | `_to_delete/before-step39` |
| 53.2 | 15:01 | Upload from a phone: the button that shows every USB device is there from the start; the page says its number at the bottom | `_to_delete/before-step38` |
| 53.1 | 14:52 | Upload from a phone: when the list of boards is empty, **Show every USB device** tells whether the phone sees the board at all | `_to_delete/before-step37` |

## Update 52 · 2026-12-28 · `6c016af`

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
