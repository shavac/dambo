# dambo — AI-Powered Livestream Plugin Platform

[简体中文](README.md) | [English](README.en.md)

**dambo** is a lightweight, high-performance Bilibili live-room interaction & overlay toolkit combining **zero-code AI plugin customization**, **transparent OBS overlays & desktop floating widgets**, **desktop chat input**, **per-session recording**, and **real-time event streams** out of the box.

**Turn chat into custom overlays:** No coding skills needed—send our plugin guide to any AI assistant (ChatGPT, Claude, Gemini, DeepSeek, etc.) and answer 2 quick rounds of multiple-choice questions to generate your plugin; **or, if you are confident in describing your requirements clearly**, upload the technical specification directly and ask the AI to build strictly to spec in one shot. Drop the folder into `static/html/` and Dambo hot-reloads it in ~**200ms with no restart**, complete with a browser management console.

### Documentation & Quick Links

- **AI Plugin Skills & Spec**: [`skills/DAMBO_NEW_PLUGIN/`](skills/DAMBO_NEW_PLUGIN/SKILL.md) (Create Wizard, [中文](skills/DAMBO_NEW_PLUGIN/SKILL.zh-CN.md) / [日本語](skills/DAMBO_NEW_PLUGIN/SKILL.ja.md)) · [`skills/DAMBO_EDIT_PLUGIN/`](skills/DAMBO_EDIT_PLUGIN/SKILL.md) (Edit Wizard, [中文](skills/DAMBO_EDIT_PLUGIN/SKILL.zh-CN.md) / [日本語](skills/DAMBO_EDIT_PLUGIN/SKILL.ja.md)) · [`docs/PLUGIN_SPEC.md`](docs/PLUGIN_SPEC.md) (Authoritative Spec)
- **Architecture, Config & Contributing**: [`docs/PLUGIN_API_DESIGN.md`](docs/PLUGIN_API_DESIGN.md) (Platform Design) · [`etc/config.sample.toml`](etc/config.sample.toml) (Sample Config) · [`CONTRIBUTING.md`](CONTRIBUTING.md) (Dev & Testing Conventions)

---

## Key Capabilities & Advantages

- **High Performance & Low Resource Footprint**
  - Built on a native **Rust + Tokio + Tauri** async engine with zero-dependency Pure-Web plugins (no Electron runtime or frontend bundler overhead, bounded ring buffers, and traffic-shaping event streams), keeping CPU and memory usage minimal even during heavy chat bursts or gaming streams.

- **Desktop Control Capsule & System Tray (`dambo-ui`)**
  - Compact frameless floating toolbar: drag by the left grip handle, resize width from the right edge, switch **简体中文 / 日本語 / English** live, or control everything from the system tray.
  - Sign in via **Bilibili QR Code** and switch instantly between **My Room**, **Following Live**, **Recent Rooms**, or any pasted live URL.
- **Built-in Danmaku Chat Input Box**
  - Once signed in and connected to a room, click the **chat bubble button** on the control capsule to expand a matching full-width danmaku input bar directly underneath and send messages straight into the live chat.
- **OBS Browser Sources & Always-on-Top Desktop Overlays**
  - Copy any plugin URL into OBS Studio as a transparent Browser Source, or launch it directly as an always-on-top transparent desktop window; plugins hot-reload automatically (~200ms) with no restart needed.
- **Live Multi-Screen Sync & Cross-Plugin Communication (Zero Backend)**
  - **Control Once, Sync Everywhere**: Tweak settings, draw raffles, update scores, or make a move in the browser console or desktop widget, and every active OBS Browser Source and floating window updates in real time without a refresh.
  - **Plugins That Team Up**: Out-of-the-box live config sync (`Dambo.config`), persistent KV (`Dambo.storage`), fast in-memory state (`Dambo.memory`), pub/sub event topics (`Dambo.topics`), and centralized ACL permissions (`Dambo.acl`) over a unified host SSE bus—**build interactive mini-games, shared leaderboards, or complex mod panels with zero custom backend code**.
- **Ready-to-Use Built-in Plugins**
  - Includes a transparent OBS danmaku overlay (with 4-second gift combo merging and auto-follow bottom scroll), an interactive moderator monitor feed, a SuperChat/Guard countdown ticker, and a live **24-Point Poker** danmaku game.
- **Session Recording & Dual WebSocket Streams**
  - Continuously records chat, gifts, SuperChats, guards, room interactions, and status transitions to per-session `.redb` files under `var/sessions/` by default. Also supports headless CLI mode (`dambo-cli`) and `/ws` + `/ws/ev` feeds.

---

## Getting Started

### 1. Launch Dambo

- **Release Archive (Recommended)**: Download and extract the release bundle for your OS, then launch **`dambo-ui`** (or `Dambo.app` on macOS). Release archives already ship with a default `etc/config.toml` and all built-in plugins ready to go.
- **Headless CLI Mode**: Run **`dambo-cli`** in a terminal or server for background recording and WebSocket streaming (supports `-c` config path, `-r` room ID/URL, `--no-login`, and `--record-raw`).

<details>
<summary>Running from Source (Optional)</summary>

Requires Rust `1.90+` and Tauri v2 platform dependencies:

```bash
# Desktop Control Capsule
cargo run -p dambo-ui --release -- --config etc/config.toml

# Headless CLI Mode
cargo run -p dambo-cli --release -- --config etc/config.toml
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for testing and contribution conventions.

</details>

### 2. Sign In & Connect to a Room

1. **QR Sign In**: Click the account button on the left of the capsule and scan the QR code with the Bilibili mobile app (your session is persisted locally in `var/dambo.redb`).
2. **Connect to a Live Room**:
   - Enter a **room ID**, **short ID**, or `https://live.bilibili.com/...` URL and press `Enter` (or click **Enter**);
   - Or open the dropdown menu to pick directly from **My Room**, **Following Live**, or **Recent Rooms**.

### 3. Send Danmaku with the Chat Input Box

When you are both **signed in to Bilibili** and **connected to a live room**, the **Send Danmaku** button on the capsule becomes active:

1. Click the **chat bubble button** to expand the full-width danmaku input bar directly below the capsule (up to `40` characters per message).
2. Type your message and press **`Enter`** (or click **Send**) to post it to the live room immediately—focus stays in the input box so you can reply continuously.
3. Switching focus to OBS, games, or other windows will **not** accidentally collapse the input box; to hide it, click the toggle button again, press **`Esc`**, or click any other control button on the capsule.

> If you are not signed in or not connected to a room, the button stays disabled with a tooltip explaining why.

### 4. Use Plugins in OBS or on Your Desktop

Open **Plugins (...)** on the capsule (or **Plugins** in the system tray menu):

- **Use in OBS Studio**: Click **Copy OBS URL**, create a **Browser** source in OBS, paste the URL, and set your preferred width and height for transparent overlay rendering.
- **Float on Desktop**: Click **Open on Desktop** to pop out any plugin as a transparent desktop window. Hover near the top-right corner of the overlay to drag it, toggle **Always on Top**, or close it (or press `Esc`).
- **LAN Multi-Device Access**: To open monitor views (such as `/list/`) from a phone or tablet on the same Wi-Fi network, set `host = "0.0.0.0"` under `[server]` in `etc/config.toml`.

### 5. Plugin Management Console (`/{plugin}/m`)

Every plugin exposes a dedicated browser management page at `GET /{plugin}/m` for live configuration and permission control:

- **How to Open**: Click **Manage** on a plugin card in the control capsule, select a plugin under **Plugins -> Open Manage Page** in the system tray, or navigate directly to `http://localhost:3838/{plugin}/m` in your browser.
- **Custom Page or Built-in Console**: If the plugin folder includes `manage.html` (with optional `manage.css` / `manage.js`), Dambo serves that custom UI; otherwise Dambo automatically renders its zero-code built-in console:
  - **Live Config Form**: Renders typed controls from `plugin.json` `defaults`; changes are persisted immediately to `var/dambo.redb` and pushed live to active OBS / desktop overlay views (with per-field and full-reset support).
  - **Cross-Plugin Access Control (ACL)**: Approve, adjust, or revoke incoming data/topic access requests from other plugins, and inspect outgoing permission requests.
  - **Topics & Storage Browser**: Inspect, toggle (`public` / `private`), or remove plugin event topics, and browse/edit/clear typed keys across both `persist` and `memory` namespaces.
- **Security Boundaries**: Local browser document navigation automatically mints an `HttpOnly; SameSite=Strict` admin session cookie, and framing is blocked (`X-Frame-Options: DENY` / `CSP frame-ancestors 'none'`). When exposing `[server].host` beyond loopback (e.g. `0.0.0.0`), configure `[server].admin_token` in `etc/config.toml` so remote browsers unlock management actions via the prompt modal.

---

## Built-in Plugins

Dambo includes four ready-to-use web plugins out of the box:

| Plugin | Route | Use Case |
| --- | --- | --- |
| **`transparent-danmu`** | `/transparent-danmu/` | **Primary OBS Transparent Overlay**: pinned SuperChat/Guard bar, ephemeral enter dock, 4s sliding gift combo merging with pulse feedback, and auto-follow bottom scroll (OBS Browser Source example: `http://localhost:3838/transparent-danmu/`) |
| **`list`** | `/list/` | **Streamer / Moderator Monitor**: category filters (All / Chat / Gift & SC / Medal), manual scroll-up pause with unread counter, and sticky SC header |
| **`sc-ticker`** | `/sc-ticker/` | **SC & Guard Countdown Cards**: compact corner widget focused purely on SuperChats and Guard subscriptions |
| **`game24`** | `/game24/` | **24-Point Poker Chat Game**: deals 4 cards (A–K) each round for viewers to solve via danmaku math expressions (e.g. `(3+3)*(8-4)`), with live scoring & leaderboard; defaults to `300s` per round and supports `?timeout=300&solvable_only=false&settle_time=3.5&skip_time=2.5` |

---

## Build Plugins from Scratch with Any AI Assistant

No coding required—turn an idea into a working plugin in two simple steps with any AI assistant (ChatGPT / Claude / Gemini / DeepSeek, etc.), from a simple gift goal bar to interactive mini-games with live controller-to-OBS sync and cross-plugin state sharing (no custom backend server needed):

1. **Create a New Plugin**: Click **Copy Create Plugin Wizard** at the top of `/admin/plugins` (or activate [`skills/DAMBO_NEW_PLUGIN/`](skills/DAMBO_NEW_PLUGIN/SKILL.md) directly in a local AI IDE, which silently loads the bundled `references/PLUGIN_SPEC.md`) and follow the 5-stage guided workflow.
2. **Upgrade / Edit an Existing Plugin**: Click **Copy Edit Plugin Wizard** (or activate [`skills/DAMBO_EDIT_PLUGIN/`](skills/DAMBO_EDIT_PLUGIN/SKILL.md)) and provide your plugin folder or `.zip` for an automated spec audit, multi-Scene upgrade, and minimal-invasive refactor.
3. **Cross-Plugin Integration**: Click **Copy AI Contract** on any installed plugin in `/admin/plugins` (exports brief Markdown + JSON Schema + SDK examples) and paste it directly into your AI conversation.

> Click **Plugins Dir** in Dambo (`static/html/`) and drop in the generated folder (`plugin.html`, `plugin.json`, `plugin.css`, `plugin.js`, plus optional `manage.html` / `manage.css` / `manage.js` and `assets/`). Dambo hot-reloads it in ~200ms with no restart required. For manual development, refer to [`docs/PLUGIN_SPEC.md`](docs/PLUGIN_SPEC.md).

---

## Recording, Settings & Endpoints

### Quick Actions (`...` Menu & System Tray)

- **Always on Top**: Pin the floating control capsule above other windows.
- **Record Raw Packets (`*_raw.jsonl`)**: Optionally capture raw protocol packets. This is off by default and independent of session recording.
- **Open Config File / Recordings Folder / Logs Folder**: Jump straight to your files on disk.

### Configuration & Runtime Data

- **`etc/config.toml`** (read-only; when running from source, copy [etc/config.sample.toml](etc/config.sample.toml) to `etc/config.toml` to customize):
  - `[server]`: defaults to `0.0.0.0:3838` with `security_mode = "open"`. **`open` / `strict` is strictly an IP-based network access boundary that prevents untrusted public IPs from entering management interfaces**: `open` allows loopback & private LAN IPs to access management pages directly while still blocking public IPs unless `admin_token` / `allow_remote_manage` is set; `strict` restricts management access to loopback with strict headers and token enforcement. **Cross-plugin data read/write and private (`public: false`) topic subscriptions ALWAYS require explicit user `approve` regardless of `security_mode`.**
  - `[feed]`: controls snapshot history depth (`max_history`), room-enter alerts (`show_enter`), and fan medals (`show_medal`).
  - `[record]`: controls raw packet capture, output directory (default `var/records/`), and filename pattern.
- **`var/`** (runtime data): stores the unified embedded database `dambo.redb` (login session, room history, language preference, recording toggle, and plugin storage/ACL/topics), logs (`logs/`), session databases (`sessions/`), and optional raw captures (`records/`). To back up session history, quit the app and copy the main database together with its sibling `sessions/` directory.

### HTTP & WebSocket Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /` | Open the unified control panel (default Streamer Mode for live room controls, OBS link copy, and plugin settings drawer; toggle `Developer View` for live overview, LAN QR codes, ACL approvals, and KV/Topic data inspector) |
| `GET /admin` | Compatibility alias (`301` permanent redirect to `/`, preserving query parameters) |
| `GET /{plugin}/` | Open any built-in or custom plugin view page in a browser / OBS Browser Source (e.g. `http://localhost:3838/transparent-danmu/`) |
| `GET /{plugin}/m` | Open the plugin configuration, storage & ACL management page in a browser or inside the `/` drawer |
| `GET /sdk/dambo.js` | Embedded zero-dependency Pure-Web Plugin SDK |
| `GET /api/v1/*` | Layer 1 Plugin Platform HTTP REST + SSE APIs |
| `GET /ws` | Channel A WebSocket — real-time danmaku & overlay event feed (`Snapshot`, `Event`, `RoomState`) |
| `GET /ws/ev` | Channel B WebSocket — shaped, combo-settled event batches for bots, TTS & AI pipelines |

