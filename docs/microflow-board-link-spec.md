# Microflow：兩塊板自動夾（連接卡）設計

**狀態：未開始做。** 先改好現有細節，之後先做呢一步。
日期：2026-12-25

## 目的

第一塊板（例如 camera，publish）做完，自動留低連接資料。
第二塊板（例如 ESP32 + display，subscribe）打開嗰份資料就夾得到，唔使再逐樣剔同填。

維持原有決定：一個 program 只係一粒 chip。兩個 program 之間只係共用一張「連接卡」。

## 用家提出嘅要求

- 第一塊板要留低：publish 用嘅名、login、password、IP address 等資料。
- 第二塊板做嗰陣，打開翻呢啲資料嚟用。
- 過程愈自動愈好。
- Compile 嗰陣檢查；可能要答問題，亦可能唔使。
- Check 到行唔通，就出 warning。

以下細節係 Claude 建議，未逐項確認。

## 連接卡內容

| 項目 | 幾時記低 |
|---|---|
| 連接方式（MQTT / Own broker / ESP-NOW） | compile 成功 |
| Broker 地址、port，或者 ESP-NOW channel | compile 成功 |
| Topic、方向（發 / 收） | compile 成功 |
| 資料種類（JPEG、數字、文字、JSON） | compile 成功 |
| 規格（解像度、每秒幾張、每張最大 KB） | compile 成功 |
| Login 名、WiFi 名、Device ID | compile 成功 |
| 塊板嘅 IP address | upload 後連到 WiFi，由 serial 讀返 |

用 Own broker 時，broker 地址就係第一塊板嘅 IP，所以要等 upload 後先齊。IP 可能會變，要可以更新。

### 密碼

- WiFi 同 broker 密碼只存喺用家自己個 account，唔寫入連接卡。
- 第二塊板自動攞嚟用，畫面唔顯示。
- Share 或者 export program 時，密碼唔會跟出去。

## 流程

### 第一塊板

1. 照常設計同 compile。
2. Compile 成功，自動產生或者更新連接卡。
3. Upload 後補上 IP address。

### 第二塊板

1. 開新 program，顯示「可以連去：Camera 板」。冇舊板要夾，就用返現有嘅剔選方式。
2. 揀咗之後，自動剔啱連接方式、填好設定、加入 subscribe node。
3. 撳 compile，先核對兩邊，再 compile。

## Compile 前核對

- **夾得到**：直接 compile，唔問問題。
- **要用家揀**：只問決定唔到嗰條，例如有兩個 topic 要收邊個。
- **有風險**：出 warning，可以繼續。
- **一定行唔到**：講明原因，唔俾 upload。

出 warning 或者擋住時，盡量附一個即刻改嘅掣：

| 問題 | 掣 |
|---|---|
| 圖大過 display | 自動縮細 |
| 塊板唔支援所選連接方式 | 改用另一種 |
| 兩塊板 Device ID 相同 | 改名 |
| 第一塊板改咗 topic 或格式 | 跟新嘅，再 upload |
| 記憶體唔夠裝一張圖（例如冇 PSRAM） | 降低解像度 |

## Upload 後真機測試

Compile 過到，只代表設定夾得啱。Upload 後由第一塊板發一個測試訊息，確認第二塊板收到。
可以考慮加落現有嘅 MQTT test。

## Camera 注意

- 320×240 JPEG 估計每張約 5–15 KB，要用真機量度。
- MQTT 適合間中傳相，唔適合流暢影片。
- Own broker 會同 camera 爭記憶體，傳相建議用 PC 上面嘅 broker。
- 實時影像應該由 camera 板經 WiFi 直接串流去 display 板。
- 連接卡要分開「傳相」同「實時影像」。

## 建議次序

1. MQTT，只傳數字同文字：連接卡、自動填、核對。
2. 真機測試訊息。
3. 傳相。
4. Own broker 同 ESP-NOW。
5. 實時影像。

## 未決定

- 連接卡存喺邊度，畫面上放喺邊。
- 第一塊板改咗之後，點樣通知第二塊板。
- 一塊板同時夾幾塊板時點顯示。
