// “Install, step by step” in the help: from an empty board to a working remote control.
// Each kind of use has its own list; steps that are the same are written once. After every
// step: what you should see, so a mistake is found where it was made. A text is
// [English, Chinese (standard written)]. Used by help.js and ways.js.
const I = (() => {
  const N = (n) => `#${n}`;
  const CABLE = ["LILYGO TTGO T-Display and a USB cable that carries data (not a charge-only cable)", "LILYGO TTGO T-Display，以及可傳輸資料的 USB 線（不是只能充電的線）"];
  const OLD = ["An old Android phone with Chrome, and its charger", "一部裝有 Chrome 的舊 Android 手機，以及充電器"];
  const OWN = ["Your own phone (Android or iPhone) as the remote control", "您自己的手機（Android 或 iPhone），當作遙控器"];
  const WIFI = ["WiFi of 2.4 GHz at the place of the board: its name and password", "電路板所在位置的 2.4 GHz WiFi：名稱和密碼"];
  const DOOR = [
    ["A relay module, one channel, 5 V, that switches on with a HIGH signal of 3.3 V", "一個單路 5 V 繼電器模組，以 3.3 V 高電位觸發"],
    ["A magnetic door contact (closed while the magnet is near)", "一個門磁開關（磁鐵靠近時導通）"],
    ["A small active buzzer module, 3.3 V", "一個 3.3 V 有源蜂鳴器模組"],
  ];
  const MOTOR = [["A two-motor driver (such as TB6612 or DRV8833), two motors, and a battery of their own", "雙馬達驅動板（例如 TB6612 或 DRV8833）、兩個馬達，以及馬達專用的電池"]];
  // ── Steps used more than once ──
  const program = (ex) => ({
    t: ["Open the example", "開啟範例"], pic: "in-example",
    do: [
      ["Connect the TTGO to the PC with the USB cable and open Microflow, ✎ Edit.", "用 USB 線將 TTGO 連接到電腦，開啟 Microflow 的 ✎ Edit。"],
      ["(1) Board: choose ESP32 · LILYGO TTGO T-Display. Do this first: the list shows only the examples of the chosen board.", "（1）Board：選擇 ESP32 · LILYGO TTGO T-Display。必須先選擇電路板，因為清單只顯示該電路板的範例。"],
      ["(2) Click EXAMPLES, (3) type ttgo.", "（2）按 EXAMPLES，（3）輸入 ttgo。"],
      [`(4) Click example ${N(ex)}. (In the picture it is #81.)`, `（4）按範例 ${N(ex)}。（圖中為 #81。）`],
    ],
    see: [`${N(ex)} stands at the top left, and the boxes of the program appear.`, `左上角顯示 ${N(ex)}，並出現程式的方塊。`],
  });
  const wifi = (mqtt) => ({
    t: ["Enter your WiFi", "輸入 WiFi"], pic: "in-wifi",
    do: [
      ["At the right, tab Device, scroll down to LAN connection. (1) Network name, (2) Password. Only 2.4 GHz works.", "在右側的 Device 分頁向下捲動到 LAN connection。（1）網路名稱，（2）密碼。只支援 2.4 GHz。"],
      ...(mqtt
        ? [["(3) Broker: This PC. (4) If this button is there, press it once. The PC must be on the same network as the board, and stay on.", "（3）Broker：選擇 This PC。（4）如果出現此按鈕，請按一次。電腦必須與電路板在同一個網路，並保持開機。"]]
        : [["Leave MQTT unticked. (3) and (4) in the picture are not needed here.", "請勿勾選 MQTT。圖中的（3）和（4）在此不需要。"]]),
    ],
    see: mqtt ? ["Under Broker stands the address at which the board reaches this PC.", "Broker 下方顯示電路板連接這部電腦所用的位址。"] : ["Name and password are filled in.", "名稱和密碼已填妥。"],
  });
  const upload = (screen, extra) => ({
    t: ["Upload it to the board", "上傳到電路板"], pic: "in-upload",
    do: [
      ["(1) Click 🧪 Upload & Test at the top.", "（1）按最上方的 🧪 Upload & Test。"],
      ["(2) Press 🔌 Choose a board and pick its port. “With Simulate” must not be ticked.", "（2）按 🔌 Choose a board 並選擇連接埠。請勿勾選「With Simulate」。"],
      ["(3) Press ↥ Upload. The first time takes a few minutes. Do not unplug the cable.", "（3）按 ↥ Upload。第一次需要幾分鐘，期間請勿拔除 USB 線。"],
    ],
    see: extra || ["The board starts again and its screen shows this:", "電路板重新啟動，螢幕顯示如下："], screen,
    help: ["No port in the list? Try another cable or USB socket first. Upload fails at “Connecting”? Hold the button BOOT (Button 1, GPIO 0) while it starts.", "清單中沒有連接埠？請先更換 USB 線或插座。上傳停在「Connecting」？開始時請按住 BOOT 按鈕（Button 1，GPIO 0）。"],
  });
  const phone = (name, ble) => ({
    t: ["Connect the old phone", "連接舊手機"], pic: "in-qr", small: "in-phone",
    do: [
      ["On the PC, open this help's page at your web address (https://…), not at localhost: ☰ → Remote control → Phones.", "在電腦上用您的網址（https://…）開啟，不要使用 localhost：☰ → Remote control → Phones。"],
      ble
        ? ["Choose the phone's card. (1) Press Connect this phone. (2) The Bluetooth box must be ticked.", "選擇該手機的卡片。（1）按 Connect this phone。（2）必須勾選藍牙選項。"]
        : ["Type a name and press ＋ Add, without the Bluetooth tick. Then (1) Connect this phone; the box at (2) stays empty.", "輸入名稱並按 ＋ Add，不要勾選藍牙選項。然後（1）按 Connect this phone；（2）保持未勾選。"],
      ["(3) Scan the QR code with the old Android phone, in Chrome. The first time, log in with your account.", "（3）用舊的 Android 手機以 Chrome 掃描 QR code。第一次需要登入您的帳戶。"],
      ["On the phone, tap the one large button, ▶ Start. Allow the camera and the position.", "在手機上按唯一的大按鈕 ▶ Start，並允許使用鏡頭和位置。"],
      ...(ble ? [[`A list opens: choose ${name}, then Pair.`, `畫面會出現清單：選擇 ${name}，然後按「配對」。`]] : []),
    ],
    see: ble ? ["At the top of the page on the PC, “Phone connected” and “ESP32 connected” are green, and a picture appears.", "電腦網頁最上方的「Phone connected」和「ESP32 connected」變成綠色，並出現畫面。"] : ["“Phone connected” is green at the top of the page on the PC, and a picture appears.", "電腦網頁最上方的「Phone connected」變成綠色，並出現畫面。"],
    ...(ble ? { help: ["The list stays empty? Bluetooth of the phone on, the board within a few metres, and no other phone connected to it.", "清單是空的？請開啟手機的藍牙，將電路板放在幾公尺以內，並確認沒有其他手機已連接它。"] } : {}),
  });
  const mine = (page) => ({
    t: ["Make your own phone the remote control", "將您的手機設為遙控器"], pic: "qr",
    do: [
      [`On the PC, at your web address, open the tab ${page} and press 📱 Use on a phone.`, `在電腦上用您的網址開啟 ${page} 分頁，並按 📱 Use on a phone。`],
      ["Scan the QR code with your own phone and log in once.", "用您的手機掃描 QR code，並登入一次。"],
      ["Browser menu → Add to Home screen, and it opens like an app.", "瀏覽器選單 →「加到主畫面」，之後便可像應用程式一樣開啟。"],
      ["Switch the phone's WiFi off and try again on mobile data: that is the test for “anywhere”.", "關閉手機的 WiFi，改用行動數據再試一次：這就是「任何地方」的測試。"],
    ],
    see: ["The same buttons on your phone, and the board answers.", "手機上出現相同的按鈕，而且電路板有回應。"],
  });
  // ── The door ──
  const doorHere = {
    t: ["Test the board by itself", "單獨測試電路板"],
    do: [["Nothing is wired yet. Hold Button 1 on the board: it stands in for the door sensor.", "此時尚未接線。按住電路板上的 Button 1，它暫時代替門感測器。"], ["Let go again.", "然後放開。"]],
    see: ["Held: CLOSED. Let go: NOT CLOSED.", "按住時顯示 CLOSED，放開後顯示 NOT CLOSED。"],
    screen: [["Garage door", "#5fd8e8", 2], ["CLOSED", "#58d364", 3], ["Ready", "#fff", 2], ["Moved 0  refused 0", "#f2d14c", 1.7]],
  };
  const doorPage = (ble) => ({
    t: ["Move the relay from the page", "從網頁啟動繼電器"], pic: "garage", go: "/robot.html?page=garage&way=" + (ble ? "ble" : "mqtt"),
    do: [
      ble ? ["Open the tab Garage door and choose “Bluetooth, by the phone”.", "開啟 Garage door 分頁，選擇「Bluetooth, by the phone」。"] : ["Open the tab Garage door and choose “WiFi · MQTT”.", "開啟 Garage door 分頁，選擇「WiFi · MQTT」。"],
      ["(6) Key of the door: test-key. That is the key of the example.", "（6）門的密碼：test-key。這是範例的密碼。"],
      ["Hold Button 1 on the board (door closed) and press (4) Open the door, twice within 8 seconds.", "按住電路板上的 Button 1（代表門已關閉），在 8 秒內按兩次（4）Open the door。"],
      ["Let go of Button 1 (door open) and press twice again: “The buzzer sounds…” for 5 seconds. Try (5) Cancel too.", "放開 Button 1（代表門已開啟），再按兩次：「The buzzer sounds…」持續 5 秒。也請試按（5）Cancel。"],
    ],
    see: ["The board's screen shows “Relay ON” for half a second, and the count after “Moved” goes up.", "電路板螢幕顯示「Relay ON」半秒，而「Moved」後的次數增加。"],
  });
  const key = {
    t: ["Set your own key", "設定您自己的密碼"], pic: "in-key",
    do: [
      ["Back in ✎ Edit: (1) click the box Garage door (close the code window that opens).", "回到 ✎ Edit：（1）按 Garage door 方塊（關閉彈出的程式碼視窗）。"],
      ["At the right, tab Node, “Variables and functions”: (2) in the line String KEY = \"test-key\"; replace test-key by 12 or more letters and digits of your own. Keep the quotation marks.", "在右側 Node 分頁的「Variables and functions」中：（2）在 String KEY = \"test-key\"; 這一行，將 test-key 改成您自己的 12 個以上字母和數字。請保留引號。"],
      ["Upload again, and type the new key in the page.", "再次上傳，並在網頁輸入新的密碼。"],
    ],
    see: ["The red warning about the key of the example is gone from the page.", "網頁上關於範例密碼的紅色警告已經消失。"],
    warn: ["Do not connect a real door before this step is done.", "完成此步驟之前，請勿連接真正的門。"],
  };
  const doorWires = {
    t: ["Wire it", "接線"],
    do: [
      ["Unplug the USB cable first.", "請先拔除 USB 線。"],
      ["Wire the three parts as in the picture. Any pin marked GND (or G) will do.", "按照圖示連接三個零件。任何標示 GND（或 G）的接腳均可使用。"],
      ["Relay: COM and NO go to the two screws of the opener's wall button, beside its own two wires. Which one goes where does not matter.", "繼電器：COM 和 NO 接到開門機牆上按鈕的兩個螺絲，與原有的兩條線並聯。兩條線不分方向。"],
      ["Door contact: the magnet on the door, the contact on the frame, so that they meet when the door is closed.", "門磁開關：磁鐵裝在門上，開關裝在門框上，門關閉時兩者相對。"],
    ],
    wires: [
      [["Relay module", "繼電器模組"], [["5V", "VCC", "#d64545"], ["GND", "GND", "#333"], ["GPIO 13", "IN", "#e2892b"]], ["COM, NO → wall button of the opener", "COM、NO → 開門機的牆上按鈕"]],
      [["Door contact", "門磁開關"], [["GPIO 21", "1", "#2b7fc0"], ["GND", "2", "#333"]], ["closed = door closed", "導通 = 門已關閉"]],
      [["Buzzer module", "蜂鳴器模組"], [["3V3", "VCC", "#d64545"], ["GPIO 17", "I/O", "#1f8f5f"], ["GND", "GND", "#333"]], ["sounds 5 s before the door closes", "關門前響 5 秒"]],
    ],
    see: ["Plug the cable in again: close and open the door by hand or with its own button. The screen follows: CLOSED, NOT CLOSED.", "重新接上 USB 線，用手或原有按鈕開關門。螢幕會隨之顯示 CLOSED 或 NOT CLOSED。"],
    warn: ["Only the low-voltage wall button wires of the opener. Never 120 V mains. Leave its light beam and wall button as they are.", "只可連接開門機牆上按鈕的低壓線，絕不可連接 120 V 市電。原有的防夾紅外線裝置和牆上按鈕必須保留。"],
  };
  const doorReal = {
    t: ["First time with the real door", "首次控制真正的門"],
    do: [
      ["Stand where you see the whole door. Nobody and nothing under it.", "請站在能看到整扇門的位置，確定門下沒有人或物品。"],
      ["Open it from the page, then close it. The buzzer sounds first.", "從網頁開門，然後關門。關門前蜂鳴器會先響。"],
      ["Close once more and press Cancel while the buzzer sounds.", "再關一次門，並在蜂鳴器響時按 Cancel。"],
    ],
    see: ["The door moves, and stays still after Cancel.", "門會移動；按 Cancel 後，門保持不動。"],
  };
  const place = {
    t: ["Give everything its place", "固定所有裝置"],
    do: [
      ["The board on a USB charger of its own.", "電路板使用自己的 USB 充電器供電。"],
      ["The old phone where it sees the whole door, within a few metres of the board, on its charger. Screen on, the page in front.", "舊手機放在能拍到整扇門的位置，距離電路板幾公尺以內，並接上充電器。螢幕保持開啟，網頁在最前面。"],
    ],
    see: ["After an hour it is still “connected”.", "一小時後仍然顯示已連線。"],
  };
  // ── The robot ──
  const robotHere = (name) => ({
    t: ["Test the board by itself", "單獨測試電路板"], do: [["Press Button 1 and Button 2 on the board.", "按電路板上的 Button 1 和 Button 2。"]],
    see: ["The bottom line changes from off to ON.", "最下方一行由 off 變為 ON。"],
    screen: [[name, "#5fd8e8", 2], ["STOP", "#58d364", 3], ["Speed -", "#fff", 2], ["Outputs off off", "#f2d14c", 1.8], ["Buttons ON off", "#f2d14c", 1.8]],
  });
  const robotWires = {
    t: ["Wire the motors", "連接馬達"],
    do: [
      ["Unplug the USB cable first.", "請先拔除 USB 線。"],
      ["The four pins go to the inputs of the motor driver, as in the picture. PWM and enable inputs of the driver, if it has them, to 3V3.", "將四個接腳接到馬達驅動板的輸入端，如圖所示。如果驅動板有 PWM 或啟用輸入端，請接到 3V3。"],
      ["The motors have a battery of their own. Its minus also goes to GND of the board.", "馬達使用自己的電池，電池負極也要接到電路板的 GND。"],
    ],
    wires: [[["Motor driver", "馬達驅動板"], [["GPIO 25", "Left forward", "#e2892b"], ["GPIO 26", "Left back", "#e2892b"], ["GPIO 27", "Right forward", "#2b7fc0"], ["GPIO 33", "Right back", "#2b7fc0"], ["GND", "GND, battery −", "#333"]], ["battery + → motor supply of the driver", "電池正極 → 驅動板的馬達電源"]]],
    see: ["Wheels up, then drive forward: both turn forward. One turns the wrong way? Swap the two wires of that motor.", "先架空車輪，再向前行駛：兩個車輪都應向前轉。若其中一個方向相反，請對調該馬達的兩條線。"],
    warn: ["Never feed a motor from a pin or from the 3V3 of the board.", "絕不可用電路板的接腳或 3V3 直接為馬達供電。"],
  };
  const robotPage = (ble) => ({
    t: ["Drive it from the page", "從網頁駕駛"], pic: "robot", go: "/robot.html?way=" + (ble ? "ble" : "mqtt"),
    do: [
      ble ? ["Open the tab Robot; (3) choose “Bluetooth, by the phone”.", "開啟 Robot 分頁，（3）選擇「Bluetooth, by the phone」。"] : ["Open the tab Robot; (3) choose “WiFi · MQTT”.", "開啟 Robot 分頁，（3）選擇「WiFi · MQTT」。"],
      ["Hold (4) ▲, then let go. No motors are needed yet.", "按住（4）▲，然後放開。此時還不需要馬達。"],
    ],
    see: ["The board's screen says FORWARD while you hold, and STOP when you let go.", "按住時電路板螢幕顯示 FORWARD，放開後顯示 STOP。"],
  });
  const LCD = {
    door: [["Garage door", "#5fd8e8", 2], ["NOT CLOSED", "#58d364", 3], ["Ready", "#fff", 2], ["Moved 0  refused 0", "#f2d14c", 1.7]],
    ble: [["MF robot", "#5fd8e8", 2], ["STOP", "#58d364", 3], ["Speed -", "#fff", 2], ["Outputs off off", "#f2d14c", 1.8], ["Buttons off off", "#f2d14c", 1.8]],
    mqtt: [["Robot MQTT", "#5fd8e8", 2], ["STOP", "#58d364", 3], ["No link yet", "#fff", 2], ["Outputs off off", "#f2d14c", 1.8], ["Buttons off off", "#f2d14c", 1.8]],
    direct: [["192.168.1.50", "#5fd8e8", 2], ["STOP", "#58d364", 3], ["No link yet", "#fff", 2], ["Outputs off off", "#f2d14c", 1.8], ["Buttons off off", "#f2d14c", 1.8]],
  };
  const INSTALLS = [
    { id: "door-phone", ex: 85, way: ["Phone to phone, anywhere", "手機對手機，任何地方"], name: ["Garage door or relay, by the phone's Bluetooth", "車庫門或繼電器，透過手機藍牙"], need: [CABLE, OLD, ...DOOR, OWN], steps: [program(85), upload(LCD.door), doorHere, phone("MF door", true), doorPage(true), key, doorWires, doorReal, place, mine("Garage door")] },
    { id: "robot-phone", ex: 79, way: ["Phone to phone, anywhere", "手機對手機，任何地方"], name: ["Robot, by the phone's Bluetooth", "機器人，透過手機藍牙"], need: [CABLE, OLD, ...MOTOR, OWN], steps: [program(79), upload(LCD.ble), robotHere("MF robot"), phone("MF robot", true), robotPage(true), robotWires, mine("Robot")] },
    { id: "camera", ex: 0, way: ["Phone to phone, anywhere", "手機對手機，任何地方"], name: ["Camera only, no board", "只有鏡頭，不需要電路板"], need: [OLD, OWN], steps: [phone("", false), mine("Phones")] },
    { id: "robot-direct", ex: 83, way: ["Phone to ESP32, at home", "手機控制 ESP32，家中"], name: ["Robot, directly over your WiFi", "機器人，直接透過家中 WiFi"], need: [CABLE, WIFI, ...MOTOR, OWN], steps: [program(83), wifi(false), upload(LCD.direct, ["After a few seconds the top line shows the board's address. Yours has other numbers:", "幾秒後，最上方一行顯示電路板的位址。您的數字會有所不同："]), robotHere("192.168.1.50"), {
      t: ["Open it on your phone", "在手機上開啟"], pic: "direct", go: "/robot.html?page=direct",
      do: [["On the PC, open the tab Direct, (2) type the address, (3) press Show the QR code.", "在電腦上開啟 Direct 分頁，（2）輸入位址，（3）按 Show the QR code。"], ["Scan it with a phone on the same WiFi. No login. Hold a button.", "用連接同一個 WiFi 的手機掃描。不需要登入。按住任一方向按鈕。"]],
      see: ["The board's screen says FORWARD while you hold, and STOP when you let go.", "按住時電路板螢幕顯示 FORWARD，放開後顯示 STOP。"],
    }, robotWires] },
    { id: "robot-wifi", ex: 80, way: ["Phone to ESP32, anywhere", "手機控制 ESP32，任何地方"], name: ["Robot, by WiFi and the server", "機器人，透過 WiFi 和伺服器"], need: [CABLE, WIFI, ...MOTOR, OWN], steps: [program(80), wifi(true), upload(LCD.mqtt), robotHere("Robot MQTT"), robotPage(false), robotWires, mine("Robot")] },
    { id: "door-wifi", ex: 81, way: ["Phone and ESP32, each on WiFi", "手機與 ESP32，各自使用 WiFi"], name: ["Garage door, by WiFi and the server", "車庫門，透過 WiFi 和伺服器"], need: [CABLE, WIFI, ...DOOR, OLD, OWN], steps: [program(81), wifi(true), upload(LCD.door), doorHere, doorPage(false), key, doorWires, doorReal, phone("", false), place, mine("Garage door")] },
  ];
  return { INSTALLS, WORDS: { need: ["What you need", "所需物品"], step: ["Step", "步驟"], see: ["You should see", "您應該看到"], done: ["Done", "完成"], help: ["Not right?", "不正確？"], open: ["Open this page", "開啟這一頁"], what: ["What do you want to install?", "您想安裝哪一項？"], of: ["steps done", "個步驟已完成"], board: ["TTGO T-Display", "TTGO T-Display"], again: ["Start over", "重新開始"] } };
})();
if (typeof module !== "undefined") module.exports = I;
else {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The board's screen, as it should look (240 x 135; the rows as the program sets them).
  const screenPicture = (lines, label) => {
    let y = 6;
    const rows = lines.map(([t, c, s]) => {
      const h = s * 9;
      y += h + 4;
      return `<text x="10" y="${y - 4}" font-size="${h * 1.12}" fill="${c}">${esc(t)}</text>`;
    });
    return `<svg class="lcd" viewBox="0 0 330 150" role="img" aria-label="${esc(label + ": " + lines.map((l) => l[0]).join(", "))}"><rect x="1" y="1" width="328" height="148" rx="12" fill="#14181a"/><rect x="36" y="9" width="252" height="132" rx="4" fill="#000" stroke="#444"/><g transform="translate(40 8)">${rows.join("")}</g><circle cx="309" cy="36" r="10" fill="#c9ced1"/><circle cx="309" cy="114" r="10" fill="#c9ced1"/><rect x="0" y="60" width="16" height="30" rx="3" fill="#aab2b6"/></svg>`;
  };
  // Pins at the left, parts at the right, one straight wire for each.
  const wirePicture = (parts, L, board) => {
    const ROW = 34;
    let y = 46, s = "";
    for (const [name, wires, note] of parts) {
      const top = y, h = wires.length * ROW + 60;
      s += `<rect x="372" y="${top}" width="260" height="${h}" rx="12" fill="#fff" stroke="#9fb5a6" stroke-width="2"/><text x="386" y="${top + 24}" class="pn">${esc(name[L])}</text>`;
      wires.forEach(([pin, to, color], k) => {
        const at = top + 48 + k * ROW;
        s += `<path d="M150 ${at}H372" stroke="${color}" stroke-width="5"/><circle cx="150" cy="${at}" r="7" fill="${color}"/><circle cx="372" cy="${at}" r="7" fill="${color}"/><text x="136" y="${at + 6}" class="bp">${esc(pin)}</text><text x="388" y="${at + 6}" class="pt">${esc(to)}</text>`;
      });
      s += `<text x="386" y="${top + h - 11}" class="nt">${esc(note[L])}</text>`;
      y += h + 16;
    }
    return `<svg class="wires" viewBox="0 0 644 ${y}" role="img" aria-label="${esc(parts.map(([n, w]) => n[L] + ": " + w.map((x) => x[0] + " → " + x[1]).join(", ")).join("; "))}"><rect x="8" y="8" width="150" height="${y - 20}" rx="12" fill="#17212b"/><text x="83" y="32" class="bn">${esc(board)}</text>${s}</svg>`;
  };
  let shown = "door-phone";
  const KEEP = "mf.help.install", DONE = "mf.help.done";
  const kept = (k) => {
    try {
      return localStorage.getItem(k) || "";
    } catch {
      return "";
    }
  };
  const keep = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  };
  let done = {};
  try {
    done = JSON.parse(kept(DONE) || "{}") || {};
  } catch {}
  shown = I.INSTALLS.some((x) => x.id === kept(KEEP)) ? kept(KEEP) : shown;
  let choose = () => {};
  window.showInstall = (id) => {
    choose(id);
    document.getElementById("install").scrollIntoView({ block: "start" });
  };
  window.installPart = (lang, el, picture) => {
    const L = lang === "zh" ? 1 : 0, box = el("div"), pick = el("select"), body = el("div"), W = I.WORDS;
    const label = el("label", W.what, "insPick");
    for (const x of I.INSTALLS) {
      const o = el("option", `${x.way[L]}: ${x.name[L]}${x.ex ? ` #${x.ex}` : ""}`);
      o.value = x.id;
      pick.append(o);
    }
    label.append(pick);
    const parts = I.INSTALLS.map((x) => {
      const all = el("div", undefined, "ins"), bar = el("p", undefined, "insBar"), count = el("b"), fill = el("i"), again = el("button", W.again);
      const marks = (done[x.id] ||= []);
      const show = () => {
        const n = x.steps.filter((_, k) => marks[k]).length;
        count.textContent = `${n} / ${x.steps.length} ${W.of[L]}`;
        fill.style.width = (n / x.steps.length) * 100 + "%";
        again.hidden = !n;
      };
      again.type = "button";
      const boxes = [];
      again.onclick = () => {
        marks.length = 0;
        boxes.forEach((b) => ((b.checked = false), b.closest(".insStep").classList.remove("done")));
        keep(DONE, JSON.stringify(done));
        show();
      };
      const rail = el("span", undefined, "rail");
      rail.append(fill);
      bar.append(count, rail, again);
      const need = el("ul");
      need.append(...x.need.map((t) => el("li", t)));
      all.append(bar, el("h3", W.need), need);
      x.steps.forEach((s, k) => {
        const st = el("div", undefined, "insStep"), h = el("h3"), tick = el("label", undefined, "insDone"), t = el("input"), doing = el("ol", undefined, "steps");
        h.append(el("span", String(k + 1)), s.t[L]);
        doing.append(...s.do.map((d) => el("li", d)));
        st.append(h);
        if (s.warn) st.append(el("p", s.warn, "warn"));
        st.append(doing);
        if (s.go) {
          const a = el("a", W.open, "go");
          a.href = s.go;
          a.target = "_top";
          st.append(a);
        }
        if (s.wires) {
          const d = el("div", undefined, "insPic");
          d.innerHTML = wirePicture(s.wires, L, W.board[L]);
          st.append(d);
        }
        if (s.pic) {
          const two = el("div", undefined, s.small ? "insTwo" : "");
          two.append(picture(s.pic, s.t));
          if (s.small) two.append(picture(s.small, s.t));
          st.append(two);
        }
        const see = el("div", undefined, "see");
        see.append(el("b", W.see), el("span", s.see));
        if (s.screen) {
          const d = el("div");
          d.innerHTML = screenPicture(s.screen, W.board[L]);
          see.append(d);
        }
        st.append(see);
        if (s.help) {
          const p = el("p", undefined, "insHelp");
          p.append(el("b", W.help), " " + s.help[L]);
          st.append(p);
        }
        t.type = "checkbox";
        t.checked = !!marks[k];
        t.setAttribute("aria-label", `${W.step[L]} ${k + 1}: ${W.done[L]}`);
        st.classList.toggle("done", t.checked);
        t.onchange = () => {
          marks[k] = t.checked;
          st.classList.toggle("done", t.checked);
          keep(DONE, JSON.stringify(done));
          show();
        };
        boxes.push(t);
        tick.append(t, W.done[L]);
        st.append(tick);
        all.append(st);
      });
      show();
      return [x.id, all];
    });
    choose = (id) => {
      shown = pick.value = id;
      keep(KEEP, id);
      for (const [x, all] of parts) all.hidden = x !== id;
    };
    pick.onchange = () => choose(pick.value);
    body.append(...parts.map(([, all]) => all));
    box.append(label, body);
    choose(shown);
    return box;
  };
}
