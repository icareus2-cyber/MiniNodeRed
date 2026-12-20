# Microflow phone panel

A phone app (PWA) with **switches**, **toggle buttons** or **push buttons** (1 to 10) that control a Microflow board through an MQTT broker. It is a set of static files: put this folder on any HTTPS host, then each phone sets itself up in **⚙ Setup**.

The board side is Microflow example **#56 Phone switch panel (ESP32-C3)**.

## Deploy to Cloudflare Pages (free)

You do this once. Every phone then uses the same address.

**In the browser:**

1. Log in at dash.cloudflare.com, then go to **Workers & Pages → Create → Pages → Upload assets**.
2. Name the project, e.g. `my-panel`. The address will be `https://my-panel.pages.dev`.
3. Drag this `phone-panel` folder in, then click **Deploy**.

**From a terminal:**

```
npx wrangler login
npx wrangler pages deploy phone-panel --project-name my-panel
```

`_headers` sets the security headers that Cloudflare Pages sends. The page loads only its own files and talks only to brokers over `wss://`.

To update the panel later, deploy the folder again. Raise `VERSION` in `sw.js` so that installed phones fetch the new files.

## Set up a phone

1. Open the address on the phone. **Setup** opens the first time.
2. Fill in Setup:
   - **Style:** switches, toggle buttons or push buttons.
   - **How many:** 1–10, and a name for each.
   - **Broker:** choose one, and enter the cluster address and login for EMQX Cloud Serverless.
   - **Device ID:** the board's, from Microflow's Device panel.
   - **Setup PIN:** optional. It locks ⚙ Setup so others can't change the panel.
3. Press **Save and connect**. The panel shows **Broker connected** and **Board …: online** once the board is up.
4. In the browser menu, choose **Add to Home screen** to install the app.
5. Optional: **Copy setup link** makes a link that sets up another phone the same way. The link doesn't include the password or the board's access key: those come only with the QR codes Microflow's 📱 PWA button shows (behind its login), one per phone with that phone's own key, so phones that scan them need no typing. Each phone also makes up its own code the first time (kept on the phone, sent as `t` with the key, never in a link): the board pairs each key with the first phone that uses it, so a copied QR code doesn't work on another phone (`phone unpair N` in the board's terminal lets a phone pair again).

Settings stay on the phone, in the browser's storage for this site. The MQTT password is stored there too, so use a broker login made only for the panel.

## Brokers

| Broker | Phone (WebSocket) | Board (Microflow Device panel) | Login |
|---|---|---|---|
| EMQX Cloud Serverless (free quota) | `wss://<address>:8084/mqtt` | host `<address>`, port `8883` (TLS) | yes: create it in the deployment's Access Control → Authentication |
| HiveMQ Cloud (its free Serverless plan ends on 2026-12-31) | `wss://<cluster>:8884/mqtt` | host `<cluster>`, port `8883` (TLS) | yes: create it in the cluster's Access Management |
| HiveMQ public | `wss://broker.hivemq.com:8884/mqtt` | host `broker.hivemq.com`, port `8883` | none: **anyone can switch your board**, so use it for tests only |
| EMQX public | `wss://broker.emqx.io:8084/mqtt` | host `broker.emqx.io`, port `8883` | none: tests only |

On port 8883 the board connects with TLS and checks the broker's certificate. This works on ESP32 boards.

A static host can't run a broker such as Mosquitto. The broker is a separate service: EMQX Cloud Serverless, or your own server.

## Messages

These are the topics and payloads of Microflow's PWA node, with the node's id as the panel ID (`panel` in example #56):

| Direction | Topic | Payload |
|---|---|---|
| phone → board | `microflow/<device>/pwa/<panel>/in` | `{"key":"S1","n":1,"on":1}` for a switch or toggle; `{"n":1,"press":1}` then `0` for a push button; `{"get":1}` when the panel opens |
| board → phone | `microflow/<device>/pwa/<panel>/out` (retained) | `{"on":[1,0,…],"text":"…"}`: the board's real state, plus an optional line of text |
| board | `microflow/<device>/status` (retained) | `online` / `offline` |

A control shows "…" until the board confirms it. If the board doesn't answer within 4 seconds, the control goes back and the panel says so.

mqtt.js (MIT licence) is in `vendor/`.
