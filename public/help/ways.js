// “Which connection do you need?” in the help: the kinds of phone connection, each with a
// moving picture of how it works. A text is [English, Chinese]; \n starts a second line.
// Pictures are drawn here (640 wide), so that their words follow the language.
const WAYS = [
  {
    id: "phones", icons: ["phone", "server", "camera", "~esp"], ready: true,
    name: ["Phone to phone, anywhere (+ ESP32)", "手機對手機，任何地方（加 ESP32）"],
    says: ["You see through the phone at the other end, and it works a door, a relay or a robot for you by Bluetooth.", "您可以看到另一部手機拍攝的畫面，它再透過藍牙為您控制門、繼電器或機器人。"],
    zones: [[246, 50, 386, 236, ["The other end", "另一端"]]],
    nodes: { you: ["phone", 40, 165, ["You", "您"]], server: ["server", 172, 165, ["Microflow\nserver", "Microflow\n伺服器"]], cam: ["camera", 312, 165, ["Android\nphone", "Android\n手機"]], esp: ["esp", 462, 165, ["ESP32", "ESP32"]], out: ["door", 588, 165, ["Door,\nrelay", "門、\n繼電器"]] },
    links: [["you", "server", ["Online", "網路"], 1], ["server", "cam", ["Online", "網路"], 1], ["cam", "esp", ["Bluetooth", "藍牙"], 1, "blue"], ["esp", "out", ["GPIO", "GPIO"], 0]],
    steps: [
      ["Your press goes over the internet to the server.", "您按下按鈕，指令經網際網路傳到伺服器。"],
      ["The phone at the other end receives it (WiFi or mobile data) and sends its picture back.", "另一端的手機收到指令（WiFi 或行動數據均可），同時傳回畫面。"],
      ["It passes the order to the ESP32 by Bluetooth. The ESP32 switches its pins: the relay of a door, a lamp, motors.", "它透過藍牙將指令交給 ESP32，ESP32 便切換接腳：車庫門的繼電器、電燈、馬達。"],
    ],
    gpio: ["Yes, by Bluetooth: the ESP32 needs no WiFi of its own. Without an ESP32 it is a camera only.", "有，透過藍牙：ESP32 本身不需要 WiFi。沒有 ESP32 時，只能當作鏡頭。"],
    good: ["A garage door without WiFi for the board, a robot that leaves the house, watching a room. Up to 6 phones.", "電路板沒有 WiFi 的車庫門、會外出的機器人、看顧房間。最多 6 部手機。"],
    limits: ["The phone at the other end must be Android with Chrome, within a few metres of the ESP32, screen on and the page in front. If it is flat, nothing can be switched. One ESP32 takes one phone.", "另一端的手機必須是使用 Chrome 的 Android 手機，距離 ESP32 幾公尺以內，螢幕保持開啟，網頁放在最前面。手機沒電時，便無法控制任何裝置。一塊 ESP32 只能連接一部手機。"],
    install: ["door-phone", "robot-phone", "camera"], open: "/robot.html?page=phones",
  },
  {
    id: "home", icons: ["phone", "esp", "phone"], ready: false,
    name: ["Phone to phone, at home", "手機對手機，家中"],
    says: ["The ESP32 is the server. Nothing leaves the house.", "ESP32 本身就是伺服器，資料不會離開家中。"],
    zones: [[12, 50, 616, 236, ["Home WiFi", "家中 WiFi"]]],
    nodes: { a: ["phone", 100, 170, ["Phone 1", "手機 1"]], esp: ["esp", 320, 170, ["ESP32\n= server", "ESP32\n= 伺服器"]], b: ["phone", 540, 170, ["Phone 2", "手機 2"]] },
    links: [["a", "esp", ["WiFi", "WiFi"], 1], ["esp", "b", ["WiFi", "WiFi"], 1]],
    steps: [
      ["Both phones open the web page that the ESP32 itself serves.", "兩部手機都開啟 ESP32 提供的網頁。"],
      ["What one phone sends, the ESP32 passes to the other: buttons, words, readings.", "一部手機送出的內容，由 ESP32 傳給另一部：按鈕、文字、讀數。"],
    ],
    gpio: ["Yes, straight on the ESP32's own pins. No Bluetooth needed.", "有，直接使用 ESP32 自己的接腳，不需要藍牙。"],
    good: ["A bell, a call button or messages between rooms, also without internet.", "門鈴、呼叫按鈕、房間之間傳送訊息，斷網時也可以使用。"],
    limits: ["No moving camera picture: a browser opens the camera only for an https page, and the page of an ESP32 is http. Only on the same WiFi.", "沒有即時鏡頭畫面：瀏覽器只允許 https 網頁使用鏡頭，而 ESP32 提供的是 http 網頁。只限同一個 WiFi。"],
  },
  {
    id: "direct", icons: ["phone", "esp"], ready: true,
    name: ["Phone to ESP32, at home", "手機控制 ESP32，家中"],
    says: ["The shortest way: phone, WiFi, board.", "最短的路徑：手機、WiFi、電路板。"],
    zones: [[12, 50, 616, 236, ["Home WiFi", "家中 WiFi"]]],
    nodes: { you: ["phone", 95, 170, ["You", "您"]], esp: ["esp", 335, 170, ["ESP32", "ESP32"]], out: ["motor", 550, 170, ["Motor, relay,\nlamp", "馬達、繼電器、\n電燈"]] },
    links: [["you", "esp", ["WiFi", "WiFi"], 1], ["esp", "out", ["Wires (GPIO)", "電線（GPIO）"], 1]],
    steps: [
      ["The ESP32 serves a page with buttons. Your press goes straight to it.", "ESP32 提供一個有按鈕的網頁，您按下按鈕，指令便直接傳給它。"],
      ["The ESP32 switches its pins and answers with what it did.", "ESP32 切換接腳，並回報執行結果。"],
    ],
    gpio: ["Yes. No Bluetooth, no server, no login.", "有。不需要藍牙、伺服器或登入。"],
    good: ["A robot or a lamp at home, also when the PC is off or the internet is down.", "在家中控制機器人或電燈，電腦關機或斷網時也可以使用。"],
    limits: ["Only on the same WiFi, and everyone on that WiFi can use it: not for a door. No camera.", "只限同一個 WiFi，而且連接該 WiFi 的人都可以使用，因此請勿用來控制門。沒有鏡頭。"],
    install: ["robot-direct"], open: "/robot.html?page=direct",
  },
  {
    id: "far", icons: ["phone", "server", "esp"], ready: true,
    name: ["Phone to ESP32, anywhere", "手機控制 ESP32，任何地方"],
    says: ["The board is on WiFi itself and keeps in touch with the server.", "電路板自行連接 WiFi，並一直與伺服器保持聯繫。"],
    zones: [[350, 50, 278, 236, ["Home", "家中"]]],
    nodes: { you: ["phone", 65, 165, ["You", "您"]], server: ["server", 225, 165, ["Server\n+ broker", "伺服器\n+ broker"]], esp: ["esp", 415, 165, ["ESP32", "ESP32"]], out: ["motor", 565, 165, ["Motor,\nrelay", "馬達、\n繼電器"]] },
    links: [["you", "server", ["Internet", "網路"], 1], ["server", "esp", ["WiFi", "WiFi"], 1], ["esp", "out", ["GPIO", "GPIO"], 1]],
    steps: [
      ["Your press goes over the internet to the server.", "您按下按鈕，指令經網際網路傳到伺服器。"],
      ["The broker (the post office for messages) hands it to the ESP32 over WiFi.", "Broker（訊息的郵局）透過 WiFi 將指令交給 ESP32。"],
      ["The ESP32 switches its pins and reports back.", "ESP32 切換接腳，並回報結果。"],
    ],
    gpio: ["Yes. No Bluetooth, and no second phone.", "有。不需要藍牙，也不需要第二部手機。"],
    good: ["Switching things at home while you are out.", "外出時控制家中的裝置。"],
    limits: ["The place of the ESP32 needs WiFi (2.4 GHz) with internet. No camera picture.", "ESP32 所在的地方必須有可以上網的 WiFi（2.4 GHz）。沒有鏡頭畫面。"],
    install: ["robot-wifi"], open: "/robot.html?way=mqtt",
  },
  {
    id: "fixed", icons: ["phone", "server", "camera", "+esp"], ready: true,
    name: ["Phone and ESP32, each on WiFi", "手機與 ESP32，各自使用 WiFi"],
    says: ["For a garage: the phone looks, the ESP32 works. Each has its own line.", "適合車庫：手機負責觀看，ESP32 負責動作，兩者各有自己的連線。"],
    zones: [[362, 14, 266, 302, ["Garage, with WiFi", "車庫，有 WiFi"]]], tall: true,
    nodes: { you: ["phone", 65, 165, ["You", "您"]], server: ["server", 235, 165, ["Server\n+ broker", "伺服器\n+ broker"]], cam: ["camera", 455, 98, ["Old phone", "舊手機"]], esp: ["esp", 455, 236, ["ESP32", "ESP32"]], out: ["door", 580, 236, ["Door", "門"]] },
    links: [["you", "server", ["Internet", "網路"], 1], ["server", "cam", ["", ""], 1], ["server", "esp", ["", ""], 1], ["esp", "out", ["", ""], 0]],
    steps: [
      ["Your press goes to the server.", "您按下按鈕，指令傳到伺服器。"],
      ["The old phone sends the picture, so you see the door first.", "舊手機傳回畫面，讓您先看清楚門的情況。"],
      ["The ESP32 gets the order over WiFi and works the relay of the door.", "ESP32 透過 WiFi 收到指令，再以繼電器開門。"],
    ],
    gpio: ["Yes, over WiFi. No Bluetooth: the door works even when the phone is flat.", "有，透過 WiFi，不需要藍牙：即使手機沒電，門仍然可以操作。"],
    good: ["A garage door, a gate, anything that stays in one place.", "車庫門、閘門，以及任何固定在一個地方的裝置。"],
    limits: ["Needs WiFi (2.4 GHz) with internet at that place. The door has its own key.", "該處必須有可以上網的 WiFi（2.4 GHz）。門有自己的密碼。"],
    install: ["door-wifi"], open: "/robot.html?page=garage&way=mqtt",
  },
  {
    id: "sim", icons: ["phone", "server", "sim", "car"], ready: false,
    name: ["Phone to a board with its own SIM card", "手機控制自備 SIM 卡的電路板"],
    says: ["For a car or a place without WiFi: the board has 4G and GPS itself. No second phone.", "適合汽車或沒有 WiFi 的地方：電路板本身已有 4G 和 GPS，不需要第二部手機。"],
    zones: [[338, 50, 290, 236, ["Anywhere with a 4G signal", "任何有 4G 訊號的地方"]]],
    nodes: { you: ["phone", 65, 165, ["You", "您"]], server: ["server", 225, 165, ["Server\n+ broker", "伺服器\n+ broker"]], sim: ["sim", 412, 165, ["LILYGO\nT-SIM7670G S3", "LILYGO\nT-SIM7670G S3"]], out: ["car", 565, 165, ["Car: horn,\nlight, sensor", "汽車：喇叭、\n燈、感測器"]] },
    links: [["you", "server", ["Internet", "網路"], 1], ["server", "sim", ["4G", "4G"], 1], ["sim", "out", ["GPIO", "GPIO"], 1]],
    steps: [
      ["You open the page: it shows the last place the server knows, and passes your orders on.", "您開啟網頁，頁面會顯示伺服器所知的最後位置，並轉達您的指令。"],
      ["The board goes online with its own SIM card, sends its GPS position and fetches the orders. In between it sleeps, to spare the battery.", "電路板使用自己的 SIM 卡上網，送出 GPS 位置並取得指令。其餘時間進入休眠，以節省電池。"],
      ["It switches its pins, and a motion sensor can wake it when the car is moved.", "它會切換接腳；汽車被移動時，動作感測器可以將它喚醒。"],
    ],
    gpio: ["Yes, on the board's own pins. No WiFi, no Bluetooth.", "有，直接使用電路板自己的接腳，不需要 WiFi 或藍牙。"],
    good: ["Finding a car, a trailer or a boat; a shed or a field without WiFi. It starts by itself when the power comes back, which a phone does not.", "尋找汽車、拖車或船隻，以及沒有 WiFi 的倉庫或田地。恢復供電後會自動啟動，手機則不會。"],
    limits: ["Needs a data SIM card with a monthly plan; ask the carrier whether it accepts the SIM7670G. The GPS antenna must see the sky, and in an underground car park there is no position. In a car: a fuse close to the battery, a 12 V to 5 V converter made for cars, and a cut-off at low voltage. Never use it to stop a running engine.", "需要有月費數據計劃的 SIM 卡，請先向電訊商確認是否接受 SIM7670G。GPS 天線必須朝向天空，地下停車場無法定位。安裝在汽車時，必須在電池附近加裝保險絲，使用汽車專用的 12 V 轉 5 V 模組，並設有低電壓自動斷電。切勿用來關閉行駛中的引擎。"],
    soon: ["Microflow cannot make the program for this board yet: the 4G and GPS parts have to be written and tried on a real board first. Look for the version “S3 Standard”: it uses the least power asleep and has a camera connector.", "Microflow 尚未能為這塊電路板產生程式：必須先編寫 4G 和 GPS 零件，並在實際的電路板上測試。選購時請留意「S3 Standard」版本：休眠時最省電，並設有鏡頭接口。"],
  },
];
const WAY_WORDS = {
  press: ["Orders", "指令"], back: ["Picture, answers", "畫面、回應"],
  gpio: ["Pins (GPIO)", "GPIO 控制"], good: ["Good for", "適合用途"], limits: ["Mind", "注意事項"],
  open: ["Open this page", "開啟這一頁"], setup: ["Install:", "安裝："],
  soon: ["Not ready yet", "尚未完成"], again: ["↑ Choose another", "↑ 選擇其他方式"], pick: ["Choose a kind of connection", "選擇一種連線方式"],
};
if (typeof module !== "undefined") module.exports = { WAYS, WAY_WORDS };
else {
  /* global I */
  // The parts of the pictures, each around 0,0.
  const ICON = {
    phone: '<rect x="-23" y="-40" width="46" height="80" rx="8" fill="#23332c"/><rect x="-18" y="-31" width="36" height="58" rx="2" fill="#dff1d3"/><rect x="-12" y="-22" width="24" height="12" rx="4" fill="#1f6b52"/><rect x="-12" y="-4" width="24" height="12" rx="4" fill="#e2892b"/><circle cy="33.5" r="3" fill="#dff1d3"/>',
    camera: '<rect x="-23" y="-40" width="46" height="80" rx="8" fill="#23332c"/><rect x="-18" y="-31" width="36" height="58" rx="2" fill="#bfe0f2"/><path d="M-18 14 -6 0 2 9 9 2 18 14V27H-18Z" fill="#7fae86"/><circle cy="-12" r="9" fill="#23332c"/><circle cy="-12" r="5" fill="#6db3dd"/><circle cy="33.5" r="3" fill="#dff1d3"/>',
    server: '<g stroke="#fff" stroke-width="2"><rect x="-36" y="-37" width="72" height="24" rx="5" fill="#1f6b52"/><rect x="-36" y="-12" width="72" height="24" rx="5" fill="#1f6b52"/><rect x="-36" y="13" width="72" height="24" rx="5" fill="#1f6b52"/></g><g fill="#c3e7aa"><circle cx="-25" cy="-25" r="4"/><circle cx="-25" r="4"/><circle cx="-25" cy="25" r="4"/></g><g stroke="#8fc3a6" stroke-width="3"><path d="M-10-25H26M-10 0H26M-10 25H26"/></g>',
    esp: `<g fill="#c9a24a">${[-24, -12, 0, 12, 24].map((y) => `<rect x="-36" y="${y - 3}" width="72" height="6"/>`).join("")}</g><rect x="-29" y="-38" width="58" height="76" rx="5" fill="#17212b"/><rect x="-20" y="-16" width="40" height="36" rx="2" fill="#b9c1c6"/><path d="M-19-22V-32H-9V-25H1V-32H11V-25H19V-32" fill="none" stroke="#e0b64a" stroke-width="3"/><rect x="-9" y="27" width="18" height="11" rx="2" fill="#8b959b"/>`,
    sim: `<path d="M22-30V-50" stroke="#23332c" stroke-width="5" stroke-linecap="round"/><path d="M30-54q5 6 0 12M37-58q9 10 0 20" stroke="#d9480f" stroke-width="3" stroke-linecap="round"/><g fill="#c9a24a">${[-24, -12, 0, 12, 24].map((y) => `<rect x="-36" y="${y - 3}" width="72" height="6"/>`).join("")}</g><rect x="-29" y="-38" width="58" height="76" rx="5" fill="#17212b"/><rect x="-21" y="-30" width="42" height="25" rx="2" fill="#b9c1c6"/><path d="M-15 3H8L16 11V31H-15Z" fill="#f4f1e6"/><rect x="-8" y="13" width="16" height="12" rx="2" fill="#e0b64a"/>`,
    car: '<path d="M-40 8Q-40-6-26-8L-14-26H14L27-8Q40-6 40 8V18H-40Z" fill="#2b7fc0"/><path d="M-17-9-9-20H-2V-9ZM3-9V-20H11L18-9Z" fill="#dff1f9"/><g fill="#23332c"><circle cx="-22" cy="19" r="10"/><circle cx="22" cy="19" r="10"/></g><g fill="#b9c1c6"><circle cx="-22" cy="19" r="4"/><circle cx="22" cy="19" r="4"/></g>',
    motor: '<circle r="33" fill="#3b4a43"/><circle r="22" fill="#b9c1c6"/><g stroke="#3b4a43" stroke-width="5"><path d="M0-22V22M-19-11 19 11M-19 11 19-11"/></g><circle r="7" fill="#e2892b"/>',
    door: '<path d="M-38-14 0-40 38-14V38H-38Z" fill="#c98f62"/><rect x="-28" y="-8" width="56" height="46" fill="#f7f7f4"/><path d="M-28 4H28M-28 15H28M-28 26H28" stroke="#a5a196" stroke-width="3"/>',
  };
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The moving picture of one kind. L: 0 English, 1 Chinese.
  function wayPicture(w, L) {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const words = (t, x, y, more = "") => t.split("\n").map((line, k) => `<text x="${x}" y="${y + k * 22}" ${more}>${esc(line)}</text>`).join("");
    let s = "", dots = "", tags = "", n = 0;
    for (const [x, y, wd, h, t] of w.zones) s += `<rect x="${x}" y="${y}" width="${wd}" height="${h}" rx="16" fill="#e8f3df" stroke="#9fc48d" stroke-width="2" stroke-dasharray="7 6"/>` + words(t[L], x + 16, y + 26, 'class="zone"');
    for (const [from, to, label, num, look] of w.links) {
      const [, x1, y1] = w.nodes[from], [, x2, y2] = w.nodes[to], d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
      const a = [x1 + ux * 44, y1 + uy * 44], b = [x2 - ux * 44, y2 - uy * 44], at = (o) => `M${(a[0] - uy * o).toFixed(1)} ${(a[1] + ux * o).toFixed(1)}L${(b[0] - uy * o).toFixed(1)} ${(b[1] + ux * o).toFixed(1)}`;
      const color = look === "blue" ? "#2b6cb0" : "#5d7a6b";
      s += `<path d="${at(0)}" stroke="${color}" stroke-width="5" stroke-linecap="round" ${look === "blue" ? 'stroke-dasharray="2 10"' : ""}/>`;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (num) {
        n++;
        tags += `<circle cx="${mx}" cy="${my - 25}" r="13" fill="#d9480f"/><text x="${mx}" y="${my - 19}" class="num">${n}</text>`;
        tags += words(label[L], mx, my + 31, `class="link" fill="${color}"`);
      }
      const dot = (path, fill, wait) => (still ? "" : `<circle r="7" fill="${fill}" stroke="#fff" stroke-width="2" opacity="0"><animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.1;.9;1" dur="1.6s" begin="${wait}s" repeatCount="indefinite"/><animateMotion path="${path}" dur="1.6s" begin="${wait}s" repeatCount="indefinite"/></circle>`);
      const back = `M${b[0]} ${b[1]}L${a[0]} ${a[1]}`;
      dots += dot(at(0), "#e2892b", 0) + dot(back, "#2b7fc0", 0.8);
    }
    for (const [kind, x, y, t] of Object.values(w.nodes)) s += `<g transform="translate(${x} ${y})">${ICON[kind]}</g>` + words(t[L], x, y + 63, 'class="node"');
    return `<svg viewBox="${w.tall ? "0 4 640 322" : "0 42 640 252"}" role="img" aria-label="${esc(w.name[L] + ": " + w.says[L])}" fill="none">${s}${dots}${tags}</svg>`;
  }
  // Between two of them: a line, "~" Bluetooth, "+" side by side (each with its own line to the server).
  const join = (k, x) =>
    k[0] === "+" ? `<path d="M${x - 6} 22h12M${x} 16v12" stroke="#d9480f" stroke-width="3"/>` : k[0] === "~" ? `<path d="M${x - 9} 22h20" stroke="#2b6cb0" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 7"/>` : `<path d="M${x - 9} 22h18" stroke="#5d7a6b" stroke-width="3"/>`;
  const small = (w) => {
    const step = 62, width = w.icons.length * step;
    return `<svg class="mini" viewBox="0 0 ${width} 44" width="${width}" height="44" aria-hidden="true">${w.icons.map((k, i) => (i ? join(k, i * step) : "") + `<g transform="translate(${i * step + 31} 22) scale(.5)">${ICON[k.replace(/^[~+]/, "")]}</g>`).join("")}</svg>`;
  };
  // Cards to choose from; under them the chosen kind. All kinds stay in the page: the search finds them.
  window.wayChooser = (lang, el) => {
    const L = lang === "zh" ? 1 : 0, box = el("div"), cards = el("div", undefined, "wayCards"), shown = [];
    cards.setAttribute("role", "group");
    cards.setAttribute("aria-label", WAY_WORDS.pick[L]);
    let now = WAYS[0].id;
    try {
      now = WAYS.find((w) => w.id === localStorage.getItem("mf.help.way"))?.id || now;
    } catch {}
    const choose = (id) => {
      now = id;
      for (const [w, card, part] of shown) {
        card.setAttribute("aria-pressed", String(w.id === id));
        part.hidden = w.id !== id;
      }
    };
    for (const w of WAYS) {
      const card = el("button"), part = el("div", undefined, "way");
      card.type = "button";
      card.innerHTML = small(w);
      card.append(el("b", w.name), el("span", w.says));
      if (!w.ready) card.append(el("em", WAY_WORDS.soon));
      card.onclick = () => {
        choose(w.id);
        try {
          localStorage.setItem("mf.help.way", w.id);
        } catch {}
        part.scrollIntoView({ block: "start" }); // its title at the top (below the bar: scroll-padding)
      };
      const pic = el("div", undefined, "wayPic"), key = el("p", undefined, "wayKey");
      pic.innerHTML = wayPicture(w, L);
      key.append(el("i"), el("span", WAY_WORDS.press), el("i", undefined, "b"), el("span", WAY_WORDS.back));
      const steps = el("ol", undefined, "keys"), facts = el("dl");
      steps.append(...w.steps.map((t) => el("li", t)));
      for (const k of ["gpio", "good", "limits"]) facts.append(el("dt", WAY_WORDS[k]), el("dd", w[k]));
      const again = el("button", WAY_WORDS.again, "again");
      again.type = "button";
      again.onclick = () => box.closest("section").scrollIntoView({ block: "start" });
      part.append(again, el("h3", w.name), pic, key, steps, facts);
      const go = el("p", undefined, "wayGo");
      if (w.open) {
        go.append(el("b", WAY_WORDS.setup));
        for (const id of w.install) {
          const x = I.INSTALLS.find((k) => k.id === id), b = el("button", x.name[L] + (x.ex ? ` #${x.ex}` : ""), "go");
          b.type = "button";
          b.onclick = () => window.showInstall(id); // help/install.js
          go.append(b);
        }
        const a = el("a", WAY_WORDS.open);
        a.href = w.open;
        a.target = "_top"; // floating: the page under the help changes, the help stays
        go.append(a);
      } else go.append(el("b", WAY_WORDS.soon), ...(w.soon ? [el("span", w.soon)] : []));
      part.append(go);
      shown.push([w, card, part]);
      cards.append(card);
    }
    box.append(cards, ...shown.map(([, , part]) => part));
    choose(now);
    return box;
  };
}
