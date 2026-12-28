# 螢幕指令 Reference

更新：2026-12-27。所有螢幕用同一套：板上面自己嗰個（TTGO、Heltec）、外駁 OLED、LCD 16×2 / 20×4、彩色 TFT。

撳方塊上面個 **⚙** 可以用眼睇住設定，每句指令都有 ▶ Show 示範。

## 寫喺啲字入面嘅指令

C/C++ 同 MQTT 傳嚟嘅字都用得。`LCD1` 換做你個方塊嘅名。

| 想做乜 | 點寫 |
|---|---|
| 寫字 | `LCD1 = "Hello";` |
| 下一行（Enter） | `LCD1 = "One\nTwo";` |
| 第幾行（0 = 最頂） | `{row 1}` |
| 由左邊幾遠開始 | `{left 40}`（點；字符 LCD 就係第幾個字） |
| 顏色 | `{white}` `{green}` `{yellow}` `{cyan}` `{orange}` `{red}` `{magenta}` `{blue}` |
| 大小 | `{small}` `{medium}` `{large}` |
| 先清晒個螢幕 | `{clear}` |
| 加個數值 | `LCD1 = String("Temp ") + x;`（第一段字要用 `String( )` 包住） |

- **兩個地方，兩種寫法：**
  - C/C++ 方塊：`LCD1 = "{red}Hello\nWorld";`（要有名、`=`、引號同 `;`）
  - 訊息格（🧪 Upload & Test、MQTT、手機）：`{red}Hello\nWorld`（淨係啲字）
  - 喺訊息格貼咗成句 C，會自動淨低引號入面啲字。入面有變數（例如 `+ x`）就做唔到，要用 C/C++ 方塊。
- 指令可以疊埋：`"{row 1}{left 40}{yellow}Hello {red}hot"`
- 🧪 Upload & Test 嘅 Red、Green… 掣，就係喺訊息前面加 `{red}`、`{green}`。同一個訊息駁去 LED，LED 唔理個顏色：`{red}off` 一樣熄燈。
- 唔識嘅 `{…}`（例如 JSON）當普通字照寫。
- 螢幕做唔到嘅會略過：OLED 冇顏色；字符 LCD 冇顏色同大小。
- 只有英文字母同數字，寫唔到中文。

## 新字嚟到點處理（⚙ 入面「New text」）

| 選擇 | 效果 |
|---|---|
| Replaces the old one | 新字蓋過舊字 |
| ↧ On top, old ones move down | 新行喺最頂，舊行向下褪，滿咗最舊嗰行走 |
| ↥ At the bottom, old ones move up | 新行喺最底，舊行向上推，滿咗最舊嗰行走 |

太長會自己落下一行。收訊息（MQTT、Bluetooth、terminal）嘅新螢幕方塊，預設係「On top」；腳位數值就係「Replaces」。
喺 🧪 Upload & Test 撳方塊個 ⚙ 都改得到，改完要再 Upload。

加行嗰兩種，`{row}`、`{left}` 唔會用到。大小指令用得，每行可以唔同大細；冇寫就跟 ⚙。TTGO：細字 13 行，中碼 7 行，大字 5 行。
下面如果有另一個方塊，就只會用到嗰個方塊之前。

## 板上面自己嗰個螢幕：唔使自己駁線

喺晶片上面剔 **Screen**，Display 方塊同連線會自動出現：每個輸入一行，前面有個名。
自己駁咗線嘅，或者有開機文字嘅方塊，唔會改。舊 project 冇駁線嘅，入 🧪 Upload & Test 或者 Upload 之前會自動補返。

## 螢幕冇嘢顯示

1. 見到 `...`：螢幕冇壞，等緊第一個數值。
2. 見到 `No wire to LCD1`：冇嘢駁去嗰個方塊。
3. 見到 `Screen works`：程式入面冇 Display 方塊。
4. 外駁 I2C 螢幕全黑：Debug 版開機會自己檢查，Test 嗰度會講係線、地址定係完全冇反應。
5. TTGO 自己嗰個係 SPI，冇得答返，所以冇第 4 點嗰個檢查。全黑就再 Upload 一次先。

## 改程式嘅人睇

| 做乜 | 檔案 |
|---|---|
| 板上面自己嗰個螢幕 | `lib/displayfw.js`（`mfLcdText()`、`mfLcdAdd()`） |
| 外駁螢幕 | `lib/screenfw.js`（`MfScreen`），由 `lib/devices.js` 同 `lib/tftfw.js` 用 |
| 模擬同 ⚙ 預覽 | `public/lcdtext.js`：一定要同上面兩個 C++ 做出一樣嘅結果 |
| ⚙ 視窗 | `public/screensetup.js` |
| 自動駁線 | `public/chipuses.js` `screenShowsInputs()` |
| I2C 檢查 | `lib/i2ccheckfw.js`、`public/i2csays.js` |
| 測試 | `test/i2ccheck.test.js` |

加一個指令，要三個地方一齊加（板上面、外駁、模擬），再改呢份文件。
