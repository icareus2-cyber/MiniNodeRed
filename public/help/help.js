// The help of the Remote control page and the control panels (public/help.html), in English
// and Chinese. Each section: [id, title, parts]; a text is [English, Chinese].
// The pictures are made from the real pages; their numbers are those of the lists.
const HELP = [
  ["choose", ["Which connection do you need?", "選擇哪一種連線方式？"], [
    ["p", ["Is there a phone at the other end, an ESP32, or both? And do you use it only at home, or from anywhere? Click a card: the picture shows how it works.", "另一端是手機、ESP32，還是兩者都有？只在家中使用，還是在任何地方都要使用？請按一張卡片，圖中會顯示它的運作方式。"]],
    ["chooser"],
    ["h", ["All of them side by side", "全部比較"]],
    ["table", [["Kind", "種類"], ["Away from home", "外出時可用"], ["Without internet", "斷網時可用"], ["Camera picture", "鏡頭畫面"], ["Pins (GPIO)", "GPIO 控制"], ["Bluetooth", "使用藍牙"]], [
      [["Phone to phone, anywhere (#85, #79)", "手機對手機，任何地方（#85、#79）"], ["✓", "✓"], ["–", "–"], ["✓", "✓"], ["✓", "✓"], ["✓", "✓"]],
      [["Phone to phone, at home (not ready yet)", "手機對手機，家中（尚未完成）"], ["–", "–"], ["✓", "✓"], ["–", "–"], ["✓", "✓"], ["–", "–"]],
      [["Phone to ESP32, at home (#83)", "手機控制 ESP32，家中（#83）"], ["–", "–"], ["✓", "✓"], ["–", "–"], ["✓", "✓"], ["–", "–"]],
      [["Phone to ESP32, anywhere (#80)", "手機控制 ESP32，任何地方（#80）"], ["✓", "✓"], ["–", "–"], ["–", "–"], ["✓", "✓"], ["–", "–"]],
      [["Phone and ESP32, each on WiFi (#81)", "手機與 ESP32，各自使用 WiFi（#81）"], ["✓", "✓"], ["–", "–"], ["✓", "✓"], ["✓", "✓"], ["–", "–"]],
      [["Phone to a board with its own SIM card (not ready yet)", "手機控制自備 SIM 卡的電路板（尚未完成）"], ["✓", "✓"], ["–", "–"], ["–", "–"], ["✓", "✓"], ["–", "–"]],
    ]],
    ["p", ["Control panels with gauges, tanks and charts are on the tab More screens.", "有儀表、水箱和圖表的控制畫面，在「More screens」分頁。"]],
  ]],
  ["install", ["Install, step by step", "逐步安裝"], [
    ["p", ["Choose what you want to install and work down the list. After every step stands what you should see: go on only when it is so. Tick what is done; this browser remembers it.", "請選擇要安裝的項目，然後依序完成各個步驟。每個步驟後都說明您應該看到的結果，確認相符後才繼續。完成後請打勾，這個瀏覽器會記住進度。"]],
    ["installer"],
  ]],
  ["trouble", ["When something does not work", "無法使用時怎麼辦"], [
    ["table", [["What you see", "您看到的情況"], ["What to do", "處理方法"]], [
      [["“ESP32 not connected” (WiFi · MQTT)", "「ESP32 not connected」（WiFi · MQTT）"], ["Is #80 on the board, not #79? Is the broker running (the button in the steps)? Is the WiFi 2.4 GHz?", "電路板上的程式是否為 #80，而不是 #79？broker 是否已啟動（步驟中有按鈕）？WiFi 是否為 2.4 GHz？"]],
      [["“ESP32 not connected” (Bluetooth)", "「ESP32 not connected」（藍牙）"], ["One ESP32 takes one phone at a time. Stop the other phone, press reset on the board, then tap ▶ Start again.", "一塊 ESP32 一次只接受一部手機。請停止另一部手機，按電路板上的 reset，然後再按 ▶ Start。"]],
      [["It moves for a moment and stops", "移動一下就停止"], ["Hold the button, or tick Keep going.", "請按住按鈕，或勾選 Keep going。"]],
      [["“Phone not connected”", "「Phone not connected」"], ["On that phone, open its page again and tap ▶ Start. Keep its screen on.", "在那部手機上重新開啟網頁，並按 ▶ Start。螢幕必須保持開啟。"]],
      [["“Refused by the board”", "「Refused by the board」"], ["The key here is not the KEY in the program. After five wrong ones the board refuses everything for a minute.", "這裡的密碼與程式中的 KEY 不同。輸入錯誤五次後，電路板會在一分鐘內拒絕所有指令。"]],
      [["Direct: the page does not open", "Direct：網頁無法開啟"], ["Is the phone on the same WiFi, not on mobile data or a guest network? Has the address on the board's screen changed?", "手機是否連接同一個 WiFi，而不是行動數據或訪客網路？電路板螢幕上的位址是否已改變？"]],
      [["A red bar at the bottom of the editor", "編輯頁最下方出現紅色橫條"], ["Restart Microflow: stop-mininodered.bat, then start-mininodered.bat.", "重新啟動 Microflow：先執行 stop-mininodered.bat，再執行 start-mininodered.bat。"]],
    ]],
  ]],
  ["robot", ["Use: Robot", "使用：Robot（機器人）"], [
    ["p", ["Drives a board with two motors. The board stops by itself half a second after the last order: let go, or lose the link, and it stands still.", "控制裝有兩個馬達的電路板。收到最後一個指令半秒後，電路板會自動停止：放開按鈕或連線中斷，機器人都會停下。"]],
    ["warn", ["Put the wheels up for the first try.", "第一次測試時，請先將車輪架空。"]],
    ["pic", "robot", ["The Robot tab while it drives forward", "Robot 分頁，正在前進"]],
    ["keys", [
      ["The tabs: one for each kind of remote control.", "分頁：每種遙控各有一個。"],
      ["Green when the board answers. The number beside it is the time from your press to the board's answer.", "電路板有回應時顯示綠色。旁邊的數字是從按下按鈕到電路板回應的時間。"],
      ["How the board is reached: Bluetooth by a phone (#79), or WiFi (#80). Choose the one that is on the board.", "連接電路板的方式：透過手機藍牙（#79）或 WiFi（#80）。請選擇與電路板上的程式相同的一種。"],
      ["Hold a button to drive. On a keyboard: the arrow keys or W A S D.", "按住按鈕才會行駛。鍵盤可使用方向鍵或 W A S D。"],
      ["Stops at once. Also the space key.", "立即停止。也可以按空白鍵。"],
      ["Keep going: one press drives until the next press or STOP.", "Keep going：按一次便持續行駛，直到再按一次或按下 STOP。"],
      ["Speed, 10 to 100 %. A slow meter reads the average: 50 % is about 1.6 V.", "速度，10 至 100%。用電表量到的是平均值：50% 約為 1.6 V。"],
      ["The camera of the phone on the robot: one picture, moving pictures, torch, front camera, vibrate, speak.", "機器人上手機的鏡頭：拍一張照片、動態畫面、手電筒、前鏡頭、震動、說話。"],
      ["Press an output to switch it. The rest is what the board reads, with its GPIO number.", "按 Output 可切換開關。其餘是電路板讀取到的資料，並附有 GPIO 編號。"],
      ["Makes a QR code that opens this as a remote control on a phone.", "產生 QR code，讓手機變成遙控器。"],
      ["Everything the board reported, newest first. Scroll to look back.", "電路板回報過的所有內容，最新的在最上方。可以捲動查看以前的紀錄。"],
    ]],
  ]],
  ["garage", ["Use: Garage door", "使用：Garage door（車庫門）"], [
    ["p", ["The board presses the button of your door opener with a relay, and a sensor tells whether the door is closed. A door that is not closed moves only after the buzzer has sounded for 5 seconds.", "電路板透過繼電器代替您按下車庫門的按鈕，並以感測器判斷門是否已關閉。門未關閉時，蜂鳴器會先響 5 秒，門才會移動。"]],
    ["warn", ["Leave the opener's own light beam and wall button as they are. Look at the picture before you close: nobody and nothing under the door.", "原有的防夾紅外線裝置和牆上按鈕必須保留。關門前請先看清楚畫面，確定門下沒有人或物品。"]],
    ["pic", "garage", ["The Garage door tab while the buzzer sounds", "車庫門分頁，蜂鳴器正在響"]],
    ["keys", [
      ["The picture of the old phone in the garage.", "車庫內舊手機拍到的畫面。"],
      ["Which phone gives the picture. Add phones on the Phones tab.", "選擇使用哪一部手機的畫面。可在「Phones」分頁新增手機。"],
      ["CLOSED or NOT CLOSED, and for how long.", "CLOSED（已關閉）或 NOT CLOSED（未關閉），以及持續的時間。"],
      ["Press twice within 8 seconds: the first press takes a new picture, the second one moves the door.", "在 8 秒內按兩次：第一次會拍一張新照片，第二次門才會移動。"],
      ["While the buzzer sounds: cancels, and the door does not move.", "蜂鳴器響時可以取消，門就不會移動。"],
      ["The key of your door, the same as KEY in the program. It stays in this browser.", "您的門的密碼，與程式中的 KEY 相同。它只會儲存在這個瀏覽器中。"],
      ["When it opened, closed, was asked or refused.", "門何時開啟、關閉，以及何時有人操作或被拒絕。"],
    ]],
    ["p", ["Two ways to reach the board. WiFi · MQTT (#81): the board is on WiFi itself, so the door works even when the phone is off. Bluetooth, by the phone (#85): for a place where the board has no WiFi; the phone that shows the picture passes your orders on.", "連接電路板有兩種方式。WiFi · MQTT（#81）：電路板自行連接 WiFi，即使手機已關機，仍然可以開門。Bluetooth, by the phone（#85）：適用於電路板沒有 WiFi 的地方，由提供畫面的手機代為傳送指令。"]],
  ]],
  ["direct", ["Use: Direct", "使用：Direct（直接控制）"], [
    ["p", ["The board itself gives the phone its buttons, over your own WiFi. No server, no broker, no login; it also works while the PC is off or the internet is down.", "電路板自行向手機提供按鈕，只使用您家中的 WiFi。不需要伺服器、broker 或登入；電腦關機或網際網路中斷時仍可使用。"]],
    ["pic", "direct", ["The Direct tab", "Direct 分頁"]],
    ["keys", [
      ["Upload example #83 to the TTGO, with your WiFi (2.4 GHz). Leave MQTT unticked.", "將範例 #83 上傳到 TTGO，並輸入 WiFi（2.4 GHz）。請勿勾選 MQTT。"],
      ["The top line of the board's screen shows its address. Type it here.", "TTGO 螢幕最上方一行是它的位址，請輸入到這裡。"],
      ["Shows the QR code. Scan it with a phone on the same WiFi.", "顯示 QR code。請用連接同一個 WiFi 的手機掃描。"],
      ["Opens the board's page on this PC.", "在這部電腦上開啟電路板的網頁。"],
    ]],
    ["p", ["Whoever is on your WiFi can use it, so do not use it for a door. Give the board a fixed address in the router, and the QR code stays good.", "任何連接到您 WiFi 的人都可以使用，因此請勿用來控制門。在路由器中為電路板設定固定位址，QR code 就會一直有效。"]],
  ]],
  ["phones", ["Use: Phones", "使用：Phones（其他手機）"], [
    ["p", ["Old Android phones as cameras: see their picture and position, and work their torch and voice from here. At most 6.", "將舊的 Android 手機當作鏡頭：查看畫面和位置，也可以從這裡開啟手電筒和說話。最多 6 部。"]],
    ["pic", "phones", ["The Phones tab with two phones", "Phones 分頁，有兩部手機"]],
    ["keys", [
      ["One card for each phone. Click one to see it large.", "每部手機各有一張卡片。按一下即可放大。"],
      ["Type a name and press ＋ Add. Tick the box only if that phone connects to an ESP32 by Bluetooth.", "輸入名稱，然後按 ＋ Add。只有當手機需要透過藍牙連接 ESP32 時，才勾選該選項。"],
      ["One picture, moving pictures, torch, front camera, vibrate, speak.", "拍一張照片、動態畫面、手電筒、前鏡頭、震動、說話。"],
      ["The QR code for the phone that is the camera. Scan it with that phone, log in, tap ▶ Start.", "供擔任鏡頭的手機使用的 QR code。用那部手機掃描，登入，然後按 ▶ Start。"],
      ["The QR code for the phone that looks: this page as a remote control.", "供觀看畫面的手機使用的 QR code：將這一頁變成遙控器。"],
    ]],
    ["p", ["The phone that is the camera must keep its screen on and the page in front: Android stops the camera of a page in the background. Moving pictures use up to about 300 MB an hour.", "擔任鏡頭的手機必須保持螢幕開啟，並將網頁放在最前面：Android 會停止背景網頁的鏡頭。動態畫面每小時最多使用約 300 MB。"]],
  ]],
  ["onphone", ["Use: your phone as the remote", "使用：手機當遙控器"], [
    ["p", ["Makes a phone the remote control. Android and iPhone, in any browser.", "將手機變成遙控器。Android 和 iPhone 均可，使用任何瀏覽器都可以。"]],
    ["steps", [
      ["Open this page at your web address (https://…), not at localhost.", "請用您的網址（https://…）開啟這一頁，不要使用 localhost。"],
      ["Choose the tab, then press 📱 Use on a phone at the top.", "選擇分頁，然後按最上方的 📱 Use on a phone。"],
      ["Scan the QR code. The first time, log in with your account.", "掃描 QR code。第一次需要用您的帳戶登入。"],
      ["To keep it: the phone's browser menu → Add to Home screen.", "如要保留：手機瀏覽器選單 →「加到主畫面」。"],
    ]],
    ["pic", "qr", ["(1) the QR code, (2) the address in it. This one is only an example.", "（1）QR code，（2）其中的網址。這只是示範。"]],
    ["warn", ["The QR code of the garage door holds the key of the door. Show it only to those who may open it.", "車庫門的 QR code 含有門的密碼，只可以給有權開門的人看。"]],
    ["two", [["phone-robot", ["Robot on a phone", "手機上的 Robot"]], ["phone-garage", ["Garage door on a phone", "手機上的車庫門"]]]],
  ]],
  ["more", ["Use: More screens", "使用：More screens（更多畫面）"], [
    ["p", ["Control panels: screens with switches, gauges, tanks and charts. Yours come first, then the ready-made ones.", "控制畫面：包含開關、儀表、水箱和圖表。您自己的排在前面，接著是現成的。"]],
    ["pic", "more", ["The More screens tab", "More screens 分頁"]],
    ["keys", [
      ["Opens the screen, ready to use.", "開啟畫面，立即可以使用。"],
      ["The QR code for a phone. These screens were drawn for a wide display: turn the phone on its side.", "供手機使用的 QR code。這些畫面是為寬螢幕設計的，請將手機橫放。"],
      ["Makes a copy of a ready-made screen that is yours to change.", "將現成的畫面複製一份成為自己的，可以自由修改。"],
    ]],
    ["p", ["The auto loader, reflow oven, bottle filling line, mixing tank and lifting platform work at once without a board: the machine is simulated.", "上下板機、回焊爐、裝瓶生產線、攪拌槽和升降平台不需要電路板也可以立即使用：機器是模擬的。"]],
  ]],
  ["panels", ["Use: Control panels", "使用：控制畫面與設計"], [
    ["h", ["Use a panel", "使用"]],
    ["pic", "panel-run", ["A panel in Run", "Run 模式"]],
    ["keys", [
      ["Your panels.", "您的控制畫面。"],
      ["Design changes the panel; Run uses it.", "Design 用來修改畫面，Run 用來操作。"],
      ["Whether the panel is connected, or shows a simulated machine.", "顯示是否已連線，或正在模擬機器。"],
      ["Full screen. Esc leaves it.", "全螢幕。按 Esc 離開。"],
    ]],
    ["h", ["Design a panel", "設計"]],
    ["pic", "panel-design", ["A panel in Design", "Design 模式"]],
    ["keys", [
      ["A new panel: empty, or from a ready-made one.", "新畫面：可以從空白開始，或使用現成的畫面。"],
      ["The widgets. Click one, or drag it onto the panel.", "元件。按一下，或拖曳到畫面上。"],
      ["The panel. Drag to move, drag the orange corner to resize, Delete removes, Ctrl+Z undoes.", "畫面。拖曳可以移動，拉動橙色角可以調整大小，Delete 刪除，Ctrl+Z 還原。"],
      ["The widget you clicked: its name, colours, what it reads and what it sends.", "您所選的元件：名稱、顏色、讀取的內容和送出的內容。"],
      ["Save. Also Ctrl+S.", "儲存。也可以按 Ctrl+S。"],
      ["The board's Device ID, the broker, the size and the background.", "電路板的 Device ID、broker、大小和背景。"],
      ["Makes a Windows program (.exe) of the panel for an operator's PC.", "將畫面製作成 Windows 程式（.exe），供操作員的電腦使用。"],
    ]],
    ["p", ["Two phones: Save shows two addresses with QR codes (also: the button Two phones). Open one on the passive phone, beside the board, and the other on the active phone, which controls, and press Yes on each. An address works once, within 24 hours; the phone then stays linked by a cookie. Try the way first, without an ESP32: press Test, or any button of the panel, on the active phone, and the passive phone counts up and shows what was pressed. Then press Connect the board on the passive phone, or start it from the active phone with Connect the ESP32, and keep the page of the passive phone open. A TTGO asks once for each new phone: press its Button 1, or Allow on the active phone. The active phone then works the board from anywhere. The active phone also shows the camera of the passive phone and its place on a map, once this is allowed there; each phone can stop sharing at any time.", "兩部手機：按 Save 後會顯示兩個網址和 QR code；也可按「Two phones」再次查看。一個在開發板附近的被動手機開啟，另一個在用來控制的主動手機開啟，各按一次「是」。每個網址只能使用一次，24 小時內有效，之後手機會以 cookie 保持連接。可以先測試連接，不需要 ESP32：在主動手機按「測試」或任何按鈕，被動手機便會增加數字並顯示所按的按鈕。然後在被動手機按「Connect the board」，或在主動手機按「Connect the ESP32 連接」，並保持被動手機的頁面開啟。TTGO 會詢問是否允許新手機一次：按它的按鈕 1，或在主動手機按「允許」。之後主動手機便可以從任何地方控制開發板。在被動手機允許後，主動手機還可以看到它的鏡頭畫面和地圖位置；每部手機都可以隨時停止分享。"]],
    ["p", ["No program to write: in Design, choose a board under Board and pins and press Choose the pins for me, or click a widget and choose its GPIO under Connected to. Make the program makes the board's program; open it in the editor and press Upload. Source code shows it. Then open the panel in Chrome on the phone beside the board, press Run, and press Connect the board (Bluetooth).", "不用自己寫程式：在 Design 的「Board and pins」選擇開發板，再按「Choose the pins for me」自動分配腳位；也可以點選元件，在「Connected to」自行選擇 GPIO。按「Make the program」產生程式，在編輯器開啟後按 Upload。「Source code」可以查看原始碼。之後在開發板附近的手機用 Chrome 開啟畫面，按 Run，再按「Connect the board」經藍牙連接。"]],
    ["p", ["Computer or Phone, in the top line of Design, is the screen the panel is for. Phone gives a standing rectangle, as a phone is held. ◀ ▶ under the phone show eleven ready-made designs (smart home, garage door, camera, robot, thermostat, energy, water tank, machine, garden, sensors, and a tour group that follows its leader, which needs phones only); stop at one and change it as you like. Computer has five of its own: smart home with a doorbell, front door, cameras with an alarm, energy and machine. A panel has one drawing for each: the first time you change over, Microflow lays out yours for the other screen, and both are kept when you press Save. The linked phones show the one that was on the screen when you saved.", "Design 頂部的「Computer」和「Phone」用來選擇畫面給哪種螢幕使用。選「Phone」會顯示直立的長方形，和手機直立時一樣。手機下方的 ◀ ▶ 可以切換十一款現成設計（智能家居、車庫門、攝影機、機械人、恆溫器、用電量、水箱、機器、花園、感應器，以及只需要手機的「跟隨領隊」），選定後可以繼續修改。電腦畫面也有五款：智能家居連門鈴、大門、攝影機連警報、能源和機器。同一個 panel 為兩種螢幕各保留一個畫面：第一次切換時，程式會按您的設計自動排列另一個畫面，按 Save 時兩個畫面會一併儲存。已連接的手機會顯示您儲存時所見的畫面。"]],
    ["p", ["A widget reads the topic microflow/<Device ID>/<topic>. On the board that is a Radio out box with the same topic; what a widget sends arrives in a Radio in box.", "元件讀取的 topic 是 microflow/<Device ID>/<topic>。在電路板上，就是使用相同 topic 的 Radio out 方塊；元件送出的內容由 Radio in 方塊接收。"]],
    ["warn", ["The emergency stop of a real machine must be a hard-wired switch, never a button on a screen.", "真實機器的緊急停止必須使用實體接線的開關，絕不可以只依靠畫面上的按鈕。"]],
  ]],
];
if (typeof module !== "undefined") module.exports = { HELP };
else {
  const $ = (id) => document.getElementById(id);
  // Floating and narrow: one column. Floating but made large: as in a tab of its own.
  const floats = new URLSearchParams(location.search).has("float");
  const shape = () => document.documentElement.classList.toggle("float", floats && innerWidth < 900);
  shape();
  addEventListener("resize", () => {
    const was = document.documentElement.classList.contains("float"), at = $("menu").querySelector(".here")?.hash;
    if (was !== shape() && at) document.querySelector(at)?.scrollIntoView({ behavior: "instant" }); // the same part stays in view
  });
  const WORDS = { title: ["Installing Remote control", "安裝說明 · Remote control"], find: ["Search, such as camera or key", "搜尋，例如：鏡頭、密碼"], none: ["Nothing found. Try another word.", "找不到結果，請嘗試其他字詞。"], large: ["Open the picture in full size", "以原尺寸開啟圖片"] };
  let lang = "en";
  try {
    lang = localStorage.getItem("mf.help.lang") || (/^zh/i.test(navigator.language) ? "zh" : "en");
  } catch {}
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = Array.isArray(text) ? text[lang === "zh" ? 1 : 0] : text;
    if (cls) e.className = cls;
    return e;
  };
  const picture = (name, caption) => {
    const f = el("figure"), a = el("a"), img = el("img"), says = el("figcaption", caption);
    a.href = img.src = `/help/${name}.png`;
    a.target = "_blank";
    a.title = WORDS.large[lang === "zh" ? 1 : 0];
    img.alt = says.textContent;
    img.loading = "lazy";
    [img.width, img.height] = { robot: [1500, 1251], direct: [1500, 440], garage: [1500, 640], more: [1500, 620], "in-example": [1240, 840], "in-upload": [1240, 560], "in-wifi": [419, 752], "in-key": [574, 504], "in-qr": [1100, 800], "in-phone": [585, 495] }[name] || (name.startsWith("phone-") ? [585, 1140] : [1500, 860]);
    a.append(img);
    f.append(a, says);
    return f;
  };
  const list = (tag, cls, items) => {
    const l = el(tag, undefined, cls);
    l.append(...items.map((t) => el("li", t)));
    return l;
  };
  const PART = {
    p: (t) => el("p", t),
    h: (t) => el("h3", t),
    warn: (t) => el("p", t, "warn"),
    pic: picture,
    keys: (items) => list("ol", "keys", items),
    steps: (items) => list("ol", "steps", items),
    two: (items) => {
      const d = el("div", undefined, "two");
      d.append(...items.map(([n, c]) => picture(n, c)));
      return d;
    },
    chooser: () => window.wayChooser(lang, el), // help/ways.js
    installer: () => window.installPart(lang, el, picture), // help/install.js
    table: (head, rows) => {
      const box = el("div", undefined, "wide"), t = el("table"), h = t.createTHead().insertRow(), b = t.createTBody();
      h.append(...head.map((x) => el("th", x)));
      for (const row of rows) b.insertRow().append(...row.map((x) => el("td", x)));
      box.append(t);
      return box;
    },
  };
  function draw() {
    document.documentElement.lang = lang === "zh" ? "zh-Hant" : "en";
    const w = (k) => WORDS[k][lang === "zh" ? 1 : 0];
    $("title").textContent = w("title");
    $("find").placeholder = w("find");
    $("find").setAttribute("aria-label", w("find"));
    $("en").setAttribute("aria-pressed", String(lang === "en"));
    $("zh").setAttribute("aria-pressed", String(lang === "zh"));
    $("menu").replaceChildren();
    $("all").replaceChildren();
    for (const [id, title, parts] of HELP) {
      const s = el("section"), a = el("a", title);
      s.id = id;
      s.append(el("h2", title), ...parts.map(([kind, ...rest]) => PART[kind](...rest)));
      a.href = "#" + id;
      $("menu").append(a);
      $("all").append(s);
    }
    const none = el("p", w("none"));
    none.id = "none";
    $("all").append(none);
    search();
  }
  function search() {
    const words = $("find").value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    [...$("all").querySelectorAll("section")].forEach((s, k) => {
      const hit = words.every((x) => s.textContent.toLowerCase().includes(x));
      s.hidden = $("menu").children[k].hidden = !hit;
      shown += hit;
    });
    $("none").hidden = !!shown;
  }
  // The section on the screen is marked in the menu.
  function mark() {
    const at = [...$("all").querySelectorAll("section:not([hidden])")].filter((s) => s.getBoundingClientRect().top < 190).pop();
    for (const a of $("menu").children) a.classList.toggle("here", a.hash === "#" + (at?.id || HELP[0][0]));
    const here = $("menu").querySelector(".here"); // (floating: the menu is one row that scrolls)
    if (here) $("menu").scrollLeft = here.offsetLeft - $("menu").firstChild.offsetWidth - 24; // the first one stays at the left
  }
  const speak = (to) => {
    lang = to;
    try {
      localStorage.setItem("mf.help.lang", to);
    } catch {}
    const at = [...$("menu").children].find((a) => a.classList.contains("here"))?.hash;
    draw();
    if (at) document.querySelector(at)?.scrollIntoView({ behavior: "instant" });
    mark();
  };
  $("en").onclick = () => speak("en");
  $("zh").onclick = () => speak("zh");
  $("find").oninput = search;
  addEventListener("scroll", mark, { passive: true });
  draw();
  const go = () => location.hash && document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
  go();
  mark();
}
