# Dambo Plugin Technical Specification & SDK Contract (Authoritative Reference)

> **Single Source of Truth**: This specification defines the complete directory layout, 4-end routing (`display`/`input`/`control`/`settings`), security boundaries, `plugin.json` JSON Schema, plugin-autonomous Preset (`?preset=`) config inheritance, cross-plugin `exports` & ACL model, and `/sdk/dambo.js` v2.0.0 runtime contract for Dambo Pure-Web plugins.
> Synchronized identically into `docs/PLUGIN_SPEC.md`, `skills/DAMBO_NEW_PLUGIN/references/PLUGIN_SPEC.md`, and `skills/DAMBO_EDIT_PLUGIN/references/PLUGIN_SPEC.md`.

---

## 1. Hard Invariants (Non-Negotiable)

1. **Zero-Build Pure Web Runtime**: Plugins run directly in modern browsers, OBS Studio Browser Sources, Livehime Web Sources, and Dambo Desktop transparent overlays with **no Node/npm/bundler build step**. Never use `require()`, bare ES `import` specifiers, TypeScript syntax, or non-standard globals.
2. **Synchronous Single SDK Entry**:
   - Every `display.html`, `input.html`, `control.html`, and custom `settings.html` MUST load the SDK synchronously **before** any plugin script:
     ```html
     <script src="/sdk/dambo.js"></script>
     ```
     Never add `defer`, `async`, or `type="module"`.
   - Use `window.Dambo` for all host interactions (`Dambo.connect`, `Dambo.preset`, `Dambo.config`, `Dambo.storage`, `Dambo.memory`, `Dambo.sessions`, `Dambo.topics`, `Dambo.acl`, `Dambo.plugin`, `Dambo.plugins`). Never manually open `/ws`, `/ws/ev`, or call `fetch('/api/v1/...')`.
3. **Relative `./` Asset Paths & Zero Hardcoded Host/Port**:
   - **Only `/sdk/dambo.js` (and `/sdk/shared/*`) may start with `/`.** Every plugin-owned file (`./plugin.css`, `./plugin.js`, `./manage.css`, `./manage.js`, `./assets/...`) MUST use a `./`-prefixed relative path paired with `<base href="/<plugin-name>/">` in `<head>`.
   - Never hardcode `localhost`, `127.0.0.1`, or port numbers (such as `3838` or `3948`). Omit `url` in `Dambo.connect()` (or pass `Dambo.utils.getQueryParam('ws') || undefined`).
4. **Strict Referrer Isolation**:
   - `display.html` (and `input.html`) **MUST** include `<meta name="referrer" content="no-referrer">` so Bilibili CDN avatars (`face`) and emoticons (`emoticon` / `emots`) do not fail with HTTP `403`.
   - Custom `settings.html` (and `control.html` if calling write/admin APIs) **MUST NOT** include `no-referrer`, because management authentication relies on same-origin `Referer: /<plugin-name>/s` or `/<plugin-name>/c`.
5. **Zero `.innerHTML` (XSS Safety)**:
   - Never assign `.innerHTML` (or `outerHTML` / `insertAdjacentHTML`) anywhere in plugin HTML/JS. Always construct DOM safely with `document.createElement`, `.textContent`, `document.createTextNode`, `.replaceChildren()`, `Dambo.utils.createAvatar()`, and `Dambo.utils.renderContent()`.
6. **Transparent Overlays & Zero-Intrusion Fallback**:
   - `display.html`, `input.html`, and `control.html` MUST keep `html, body { background: transparent !important; overflow: hidden; }` so OBS Browser Sources and Dambo Desktop overlays remain pure transparent. When opened directly in a normal web browser outside a transparent host, `dambo.js` automatically applies a subtle dark translucent backdrop (`html.dambo-web-fallback`).
   - `display.html` MUST start automatically with zero clicks (no in-overlay settings buttons or hover toolbars) and keep the top-left `88px × 46px` and top-right `88px × 46px` corners clear of essential text/controls (reserved for Dambo Desktop overlay capsules).
   - If the plugin only needs configuration editing, KV inspection, topic toggles, and ACL approval, **do not generate `settings.html`**—declare typed `defaults` in `plugin.json` and Dambo automatically serves the built-in schema form at `/<plugin-name>/s`. Only create custom `settings.html` / `manage.css` / `manage.js` when custom settings workbenches are needed.
   - Missing optional ends silently fall back internally with HTTP `200` (preserving `?preset=`): `/i` → `display.html`, `/c` → `input.html` → `display.html`, `/s` → built-in schema form. Never inject or display fallback status flags.

---

## 2. Directory Layout & 4-End Routing

Plugins live under `static/html/<plugin-name>/` and hot-reload automatically (~200ms, no Dambo restart needed).
`<plugin-name>` MUST match `^[A-Za-z0-9_-]{1,64}$` and MUST NOT collide with reserved top-level routes: `ws`, `api`, `sdk`, `admin`.

```text
static/html/<plugin-name>/
├── display.html    # [Required] Display overlay -> GET /<plugin-name>/[?preset=<name>]
├── input.html      # [Optional] Interactive input -> GET /<plugin-name>/i[?preset=<name>] (fallback: display.html)
├── control.html    # [Optional] Remote/overlay control -> GET /<plugin-name>/c[?preset=<name>] (fallback: input.html -> display.html)
├── settings.html   # [Optional] Custom settings UI -> GET /<plugin-name>/s[?preset=<name>] (fallback: built-in schema form)
├── plugin.json     # [Recommended] Manifest, OBS size, typed defaults & cross-plugin exports
├── plugin.css      # [Optional] Overlay stylesheet (referenced as ./plugin.css)
├── plugin.js       # [Optional] Overlay script (referenced as ./plugin.js)
├── manage.css      # [Optional] Settings stylesheet (referenced as ./manage.css)
├── manage.js       # [Optional] Settings script (referenced as ./manage.js)
└── assets/         # [Optional] Local images, audio, fonts (referenced as ./assets/...)
```

Host Console & Built-in Routes:
- `/` — Admin Console (4-role instance status dashboard, plugin directory, ACL approval, KV/Topic inspector)
- `/canvas/` — Built-in Canvas compositor display (`?preset=chat|game|sing|watch|<custom>`)
- `/canvas/s` — Built-in Canvas preset & layer layout editor (mounts external plugins' `display` or `input` end with independent `?preset=`)
- `/<plugin>/c` & `/<plugin>/s` — Protected by `guard_manage` in Strict mode (LAN QR links auto-attach `#t=<admin_token>`).

---

## 3. `plugin.json` Manifest Specification

### 3.1 Brief Description

`plugin.json` is read-only at runtime. It defines:
- **Identity (`plugin_id`, `version`)**: forms the persistent ownership domain `namedomain = "{plugin_id}@{major}"`. Minor/patch bumps preserve persisted data and ACL grants; major bumps isolate storage cleanly.
- **OBS Dimensions (`obs.width`, `obs.height`)**: default Desktop overlay window size & recommended OBS browser source dimensions.
- **Typed Configuration Defaults (`defaults`)**: 6 strong types (`number`, `string`, `bool`, `enum`, `list`, `struct`) automatically rendered by the built-in settings form and enforced on writes across all Presets.
- **Cross-Plugin Integration Contract (`exports`)**: declares externally accessible state variables (`exports.variables`, always requiring explicit user `approve`) and subscribable Topics (`exports.topics`, distinguishing `public: true` no-approval vs. `public: false` requiring explicit user `approve`).
- **No `permissions` block**: cross-plugin permissions are never pre-declared in `plugin.json`; they are requested at runtime via `Dambo.acl.request()` and approved by the streamer.

### 3.2 JSON Schema (`plugin.json`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "DamboPluginManifest",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "plugin_id": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Logical plugin identifier (defaults to directory name; must not be ws/api/sdk/admin)."
    },
    "version": {
      "type": "string",
      "pattern": "^[0-9]+(\\.[0-9]+){0,2}$",
      "description": "Semantic version; leading major segment forms namedomain '{plugin_id}@{major}'."
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Human-readable display title."
    },
    "description": {
      "type": "string",
      "maxLength": 512,
      "description": "Short summary shown in /admin/plugins and main panel tooltips."
    },
    "obs": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "width": { "type": "integer", "minimum": 100, "maximum": 3840 },
        "height": { "type": "integer", "minimum": 60, "maximum": 2160 }
      }
    },
    "defaults": {
      "type": "object",
      "description": "Typed default configuration entries (persist:config base layer for multi-Scene inheritance).",
      "additionalProperties": { "$ref": "#/$defs/TypedConfigDefault" }
    },
    "exports": {
      "type": "object",
      "additionalProperties": false,
      "description": "External cross-plugin integration contract used for Topic pre-registration and AI contract export.",
      "properties": {
        "variables": {
          "type": "array",
          "items": { "$ref": "#/$defs/ExportedVariable" }
        },
        "topics": {
          "type": "array",
          "items": { "$ref": "#/$defs/ExportedTopic" }
        }
      }
    }
  },
  "$defs": {
    "DataType": {
      "type": "string",
      "enum": ["number", "string", "bool", "enum", "list", "struct"]
    },
    "TypedConfigDefault": {
      "type": "object",
      "required": ["type", "value"],
      "properties": {
        "type": { "$ref": "#/$defs/DataType" },
        "value": { "description": "Default value matching 'type' (top-level value must not be null)." },
        "meta": {
          "type": "object",
          "properties": {
            "label": { "type": "string" },
            "description": { "type": "string" },
            "min": { "type": "number" },
            "max": { "type": "number" },
            "step": { "type": "number" },
            "max_length": { "type": "integer", "minimum": 1 },
            "placeholder": { "type": "string" },
            "format": { "type": "string", "enum": ["integer", "slider", "color", "textarea", "url"] },
            "options": {
              "type": "array",
              "description": "Required when type == 'enum'. Items may be strings or { value, label } objects."
            },
            "item": { "type": "object", "description": "Nested element schema when type == 'list'." },
            "max_items": { "type": "integer", "minimum": 1 },
            "fields": { "type": "object", "description": "Nested field schemas when type == 'struct'." }
          }
        }
      }
    },
    "ExportedVariable": {
      "type": "object",
      "required": ["store", "namespace", "key"],
      "additionalProperties": false,
      "description": "Cross-plugin accessible state variable. Requires explicit user ACL 'approve' in ALL security modes.",
      "properties": {
        "store": {
          "type": "string",
          "enum": ["persist", "memory"],
          "description": "Storage tier. Must NOT target 'persist:config' (reserved for Scene-isolated config)."
        },
        "namespace": {
          "type": "string",
          "pattern": "^[A-Za-z0-9_.-]{1,128}$",
          "description": "Namespace name; must not be 'config' when store == 'persist'."
        },
        "key": {
          "type": "string",
          "minLength": 1,
          "maxLength": 128,
          "description": "Exact key name or template pattern (e.g. 'src:<plugin>:uid:<uid>')."
        },
        "key_pattern": {
          "type": "boolean",
          "default": false,
          "description": "Set true when 'key' contains placeholders (<...>, *)."
        },
        "type": { "$ref": "#/$defs/DataType" },
        "access": {
          "type": "string",
          "enum": ["write", "read"],
          "default": "write",
          "description": "'write' requires user approve write; 'read' requires user approve read."
        },
        "description": { "type": "string", "maxLength": 512 },
        "schema": {
          "type": "object",
          "description": "Optional explicit JSON Schema describing the value structure."
        },
        "example": { "description": "Representative JSON value example." }
      }
    },
    "ExportedTopic": {
      "type": "object",
      "required": ["name"],
      "additionalProperties": false,
      "description": "Subscribable plugin Topic pre-registered on plugin discovery/reload.",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z0-9_.-]{1,128}$",
          "description": "Topic name (must not be reserved 'dambo-scene-cfg')."
        },
        "public": {
          "type": "boolean",
          "default": false,
          "description": "true = public subscription (no ACL approval needed); false = restricted (requires explicit user approve subscribe in ALL security modes)."
        },
        "description": { "type": "string", "maxLength": 512 },
        "payload_schema": {
          "type": "object",
          "description": "Optional explicit JSON Schema describing msg.payload."
        },
        "payload_example": { "description": "Representative msg.payload JSON example." }
      }
    }
  }
}
```

### 3.3 Complete `plugin.json` Example

```json
{
  "plugin_id": "gift-goal",
  "version": "1.0.0",
  "name": "Gift Battery Goal Bar",
  "description": "Tracks paid gifts toward a live goal with multi-Scene styling and cross-plugin exports.",
  "obs": { "width": 460, "height": 180 },
  "defaults": {
    "goal_cny": {
      "type": "number",
      "value": 100,
      "meta": { "min": 1, "max": 100000, "step": 10, "format": "integer", "label": "Goal (CNY)" }
    },
    "title": {
      "type": "string",
      "value": "Today's Goal",
      "meta": { "max_length": 40, "label": "Bar Title" }
    },
    "accent_color": {
      "type": "string",
      "value": "#38bdf8",
      "meta": { "format": "color", "label": "Accent Color" }
    },
    "theme": {
      "type": "enum",
      "value": "dark",
      "meta": {
        "label": "Theme",
        "options": [
          { "value": "dark", "label": "Dark" },
          { "value": "glass", "label": "Glass" },
          { "value": "transparent", "label": "Transparent" }
        ]
      }
    }
  },
  "exports": {
    "variables": [
      {
        "store": "persist",
        "namespace": "progress",
        "key": "current",
        "type": "struct",
        "access": "write",
        "description": "External plugins may adjust goal progress (requires user approve write).",
        "schema": {
          "type": "object",
          "required": ["total_seeds", "updated_at"],
          "properties": {
            "total_seeds": { "type": "integer", "minimum": 0 },
            "updated_at": { "type": "integer" }
          }
        },
        "example": { "total_seeds": 42000, "updated_at": 1763280000000 }
      }
    ],
    "topics": [
      {
        "name": "milestone",
        "public": true,
        "description": "Broadcast when the goal reaches a milestone (public, no approval needed).",
        "payload_schema": {
          "type": "object",
          "required": ["percent", "total_cny", "goal_cny"],
          "properties": {
            "percent": { "type": "number" },
            "total_cny": { "type": "number" },
            "goal_cny": { "type": "number" }
          }
        },
        "payload_example": { "percent": 100, "total_cny": 100, "goal_cny": 100 }
      },
      {
        "name": "internal_audit",
        "public": false,
        "description": "Detailed contribution audit log (restricted, requires user approve subscribe).",
        "payload_schema": {
          "type": "object",
          "required": ["uid", "delta_seeds"],
          "properties": {
            "uid": { "type": "integer" },
            "delta_seeds": { "type": "integer" }
          }
        },
        "payload_example": { "uid": 42, "delta_seeds": 1000 }
      }
    ]
  }
}
```

---

## 4. Plugin-Autonomous Preset (`?preset=`) & Sparse Config Inheritance

### 4.1 Brief Description

Each plugin autonomously owns its own named Presets (`default` built-in base + arbitrary named presets matching `^[a-z0-9][a-z0-9_-]{0,31}$`). There is no global Scene model.
- **URL Resolution**: `?preset=<name>` selects the Preset context. Missing, empty, or `"default"` resolves to `default`. Generated URLs omit `?preset=` for `default` and append `?preset=<name>` for named presets.
- **3-Tier Sparse Inheritance**: Each config key resolves as `plugin.json defaults` → `default` overrides → `target Preset` overrides. Missing/unoverridden keys automatically fall back to `default`.
- **Automatic SDK Handling**: `Dambo.config.subscribe(cb, opts)`, `Dambo.config.get()`, `Dambo.config.set()`, `Dambo.config.reset()`, `Dambo.config.schema()`, and `Dambo.config.watch()` automatically bind to `Dambo.preset.name` and listen to both base `config` changes and the preset override topic (`dambo-preset-cfg`).
- **Custom `settings.html` Requirement**: Every custom `settings.html` MUST display the active Preset context using `Dambo.preset.name` / `Dambo.preset.list()`, support switching/creating/deleting presets, and generate links with `Dambo.preset.appendToUrl('/<plugin-name>/')`.
- **Business State vs. Config**: Business data in `Dambo.storage` / `Dambo.memory` is shared across Presets by default; only `Dambo.config` is Preset-scoped (unless a plugin intentionally keys its own storage by `Dambo.preset.name`).

### 4.2 JSON Schema (Preset List & Merged Config Entry)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "DamboPresetContracts",
  "$defs": {
    "PresetListResponse": {
      "type": "object",
      "required": ["presets"],
      "properties": {
        "presets": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["name", "label"],
            "properties": {
              "name": { "type": "string", "pattern": "^[a-z0-9][a-z0-9_-]{0,31}$" },
              "label": { "type": "string" },
              "description": { "type": "string" },
              "sort_order": { "type": "integer" }
            }
          }
        }
      }
    },
    "PresetConfigEntryView": {
      "type": "object",
      "required": ["type", "value", "overridden", "source"],
      "properties": {
        "type": { "type": "string", "enum": ["number", "string", "bool", "enum", "list", "struct"] },
        "value": {},
        "meta": { "type": "object" },
        "overridden": { "type": "boolean" },
        "source": { "type": "string", "enum": ["schema_default", "default_preset", "preset_override"] }
      }
    }
  }
}
```

### 4.3 Preset SDK Call Examples

```javascript
// Overlay (plugin.js) — automatically respects ?preset=<name> (fallback: 'default')
Dambo.config.subscribe((cfg, meta) => {
    applyConfig(cfg); // meta.preset is 'default' or the active preset name
});

// Custom manage.js — Preset selector + Preset-aware Display URL
const currentPreset = Dambo.preset.name;       // 'default' or '<name>'
const isDefault = Dambo.preset.isDefault;      // true when name === 'default'
const displayUrl = new URL(
    Dambo.preset.appendToUrl('/' + encodeURIComponent(Dambo.plugin.name) + '/'),
    window.location.origin
).href;

async function initPresetSelector(selectEl) {
    const data = await Dambo.preset.list(); // { presets: [...] }
    selectEl.replaceChildren();
    const defOpt = document.createElement('option');
    defOpt.value = 'default'; defOpt.textContent = 'Default';
    selectEl.appendChild(defOpt);
    (data.presets || []).forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.name;
        opt.textContent = p.label ? `${p.label} (${p.name})` : p.name;
        selectEl.appendChild(opt);
    });
    selectEl.value = Dambo.preset.name;
    selectEl.addEventListener('change', () => {
        const next = selectEl.value || 'default';
        const url = new URL(window.location.href);
        if (next !== 'default') url.searchParams.set('preset', next);
        else url.searchParams.delete('preset');
        window.location.href = url.toString();
    });
}
```

---

## 5. Live Event Stream SDK (`Dambo.connect` & `Dambo.utils`)

### 5.1 Brief Description

`Dambo.connect()` manages auto-reconnecting WebSockets for Bilibili live room events:
- `channel: 'feed'` (`/ws`, recommended for overlays): emits `snapshot`, `room_state`, `event`, and per-`kind` events (`chat`, `gift`, `superchat`, `super_chat`, `guard`, `guard_enter`, `enter`, `follow`, `special_follow`, `mutual_follow`, `share`, `like`, `live`, `preparing`, `room_change`, `room_silent`, `room_block`, `superchat_delete`, `warning`, `cut_off`, `reconnected`).
- `channel: 'event'` (`/ws/ev`, aggregated stream): emits `room_info`, `batch`, and `batch_item`.
- Prices (`price`) are denominated in **gold seeds** (`1000` gold seeds = `¥1` CNY; `0` for free events).

### 5.2 JSON Schema (`SnapshotItem`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "DamboSnapshotItem",
  "type": "object",
  "required": ["id", "kind", "uid", "uname", "content", "price", "timestamp"],
  "properties": {
    "id": { "type": "integer", "description": "Monotonic ring-buffer ID for deduplication." },
    "seq": { "type": "integer" },
    "kind": { "type": "string" },
    "msg_type": { "type": "integer", "description": "INTERACT_WORD subtype: 1 enter, 2 follow, 3 share, 4 special_follow, 5 mutual_follow." },
    "uid": { "type": "integer" },
    "uname": { "type": "string" },
    "face": { "type": "string" },
    "medal_name": { "type": "string" },
    "medal_level": { "type": "integer" },
    "content": { "type": "string" },
    "emoticon": { "type": "string" },
    "emots": { "type": "object", "additionalProperties": { "type": "string" } },
    "price": { "type": "integer", "minimum": 0, "description": "Gold seeds (1000 = ¥1 CNY)." },
    "num": { "type": "integer", "minimum": 0 },
    "guard_level": { "type": "integer", "enum": [1, 2, 3], "description": "1 Governor, 2 Admiral, 3 Captain." },
    "ids": { "type": "array", "items": { "type": "integer" }, "description": "Deleted SC IDs when kind == 'superchat_delete'." },
    "batch_combo_id": { "type": "string" },
    "combo_stay_time": { "type": "integer" },
    "timestamp": { "type": "integer", "description": "Unix epoch milliseconds." }
  }
}
```

### 5.3 Live Stream & `Dambo.utils` Call Examples

```javascript
const timers = Dambo.utils.createTimerBag();
const client = Dambo.connect({
    channel: 'feed',
    url: Dambo.utils.getQueryParam('ws') || undefined,
    autoReconnect: true,
    replaySnapshot: false,
    onReset: () => timers.clearAll(),
});

client.on('chat', (item, meta) => {
    if (meta && meta.isSnapshot) return;
    const row = document.createElement('div');
    row.appendChild(Dambo.utils.createAvatar(item, 'avatar'));
    const body = document.createElement('span');
    Dambo.utils.renderContent(body, item); // Zero innerHTML, supports emoticon & emots
    row.appendChild(body);
});

client.on('gift', (item, meta) => {
    if (meta && meta.isSnapshot) return;
    const g = Dambo.utils.formatGift(item);
    if (!g.isPaid) return;
    const yuan = Dambo.utils.formatPrice(g.priceSeeds); // e.g. '¥30'
});
```

Key `Dambo.utils` helpers to reuse instead of hand-rolling:
`isSuperChat`, `isPaidEvent`, `formatPrice`, `formatGift`, `formatGuard`, `formatInteract`, `createGiftComboTracker`, `createAutoScroll`, `createTimerBag`, `superChatDurationMs`, `remainingDurationMs`, `createAvatar`, `renderContent`, `formatRoomBadge`, `getQueryParam`, `getQueryBool`, `normalizeUrl`, `guardLevelName`.

---

## 6. Storage, Topics, & Cross-Plugin ACL (`Dambo` v2.0.0)

### 6.1 Brief Description

- **`Dambo.config`**: Scene-aware typed configuration (persisted under `persist:config` + per-Scene sparse overrides).
- **`Dambo.storage`**: Persistent KV store (`var/dambo.redb`, survives OBS refresh and restart).
- **`Dambo.memory`**: Volatile in-memory KV store (shared across all 4 ends `display`/`input`/`control`/`settings`, resets on Dambo restart).
- **`Dambo.topics`**: Ephemeral pub/sub event bus with persisted metadata (`public: true` = no approval; `public: false` = requires user `approve`).
- **Security Boundary**: `[server].security_mode` (`open` / `strict`) strictly controls **IP-based network access to management UIs**—it NEVER auto-grants cross-plugin variable access (`persist:<ns>` / `memory:<ns>`) or restricted Topic (`public: false`) subscriptions. Those ALWAYS require explicit user `approve` in `/admin/acl` or `/<target>/m`.
- **Quotas & Constraints**: `namespace`/`topic` match `^[A-Za-z0-9_.-]{1,128}$`; `key` is `1..=128` bytes without control chars or `/`; **top-level value must never be `null`** (use `delete()`); single value `<= 256 KB`; `mset` `<= 256` entries; per-store cap `10,000` keys / `16 MB` per `namedomain`.

### 6.2 JSON Schema (Watch Event, Topic Message & ACL Check)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "DamboPlatformEvents",
  "$defs": {
    "StoreWatchEvent": {
      "type": "object",
      "required": ["store", "owner", "namespace", "op", "keys", "ts"],
      "properties": {
        "store": { "type": "string", "enum": ["persist", "memory"] },
        "owner": { "type": "string" },
        "namespace": { "type": "string" },
        "op": { "type": "string", "enum": ["set", "delete", "mset", "clear"] },
        "keys": { "type": "array", "items": { "type": "string" } },
        "values": { "type": "object", "description": "Inlined when serialized mutation <= 16 KB." },
        "by": { "type": "string" },
        "ts": { "type": "integer" }
      }
    },
    "TopicMessage": {
      "type": "object",
      "required": ["owner", "topic", "payload", "ts"],
      "properties": {
        "owner": { "type": "string" },
        "topic": { "type": "string" },
        "payload": {},
        "ts": { "type": "integer" }
      }
    },
    "AclCheckResult": {
      "type": "object",
      "required": ["effective_level"],
      "properties": {
        "effective_level": { "type": "string", "enum": ["none", "read", "write", "subscribe"] },
        "status": { "type": "string", "enum": ["pending", "granted", "denied", "auto_granted", "none"] }
      }
    }
  }
}
```

### 6.3 Storage, Topic & Cross-Plugin ACL Call Examples

```javascript
// 1. Self Storage / Memory & Realtime Sync
await Dambo.storage.set('progress', 'current', { total_seeds: 5000, updated_at: Date.now() });
const current = await Dambo.storage.get('progress', 'current'); // KEY_NOT_FOUND -> undefined
await Dambo.storage.mset('scores', { u1: 10, u2: 20 });
await Dambo.storage.delete('scores', 'u1');
const offWatch = Dambo.storage.watch('progress', (ev) => {
    if (ev.values && ev.values.current) renderProgress(ev.values.current);
});

// 2. Publish Topics (public vs. restricted)
await Dambo.topics.publish('milestone', { percent: 100 }, { public: true, description: 'Goal milestone' });
await Dambo.topics.publish('internal_audit', { uid: 42 }, { public: false, description: 'Audit event' });

// 3. Subscribe to a Public Topic (no ACL approval required)
const offPublic = Dambo.topics.subscribe('game24', 'round', (msg) => {
    console.log(msg.payload);
});

// 4. Cross-Plugin Variable Write or Restricted Topic Subscribe (explicit user approve required)
const TARGET = 'scoreboard';
const RESOURCE = 'persist:scores'; // or 'topic:<name>' with level 'subscribe'
async function ensureApprovedAndWrite(key, payload) {
    const perm = await Dambo.acl.check(TARGET, RESOURCE);
    if (!perm || perm.effective_level !== 'write') {
        await Dambo.acl.request(TARGET, {
            resource: RESOURCE,
            level: 'write',
            reason: 'Sync game scores to scoreboard',
        });
        // Show non-intrusive hint asking streamer to approve at /admin/acl or /scoreboard/m
        return false;
    }
    await Dambo.storage.of(TARGET).set('scores', key, payload);
    return true;
}
Dambo.acl.onChange((ev) => {
    if (ev.resource === RESOURCE && ev.status === 'granted') {
        retryPendingSync();
    }
});

// 5. Remote Management Unlock (custom settings.html / control.html on 401 UNAUTHORIZED)
// await Dambo.plugin.unlockManage(token);
```

Full SDK surface summary:
- `Dambo.plugin`: `.name`, `.role` (`'display'|'input'|'control'|'settings'`), `.preset`, `.meta({ force? })`, `.contract()`, `.unlockManage(token)`
- `Dambo.plugins`: `.list()`, `.get(target)`, `.contract(target)`
- `Dambo.preset`: `.name` *(default `'default'`)*, `.isDefault`, `.list(target?)`, `.create(payload, target?)`, `.update(name, payload, target?)`, `.remove(name, target?)`, `.appendToUrl(url, overridePreset?)`
- `Dambo.config`: `.get(key?)`, `.set(key, val) | .set(map)`, `.reset(key?)`, `.schema()`, `.getForPreset(preset, key?)`, `.setForPreset(preset, keyOrMap, val?)`, `.resetForPreset(preset, key?)`, `.getEntryForPreset(preset, key?)`, `.watch(cb, opts?)`, `.watchAllPresets(cb, opts?)`, `.subscribe(onConfig, opts?)`
- `Dambo.storage` / `Dambo.memory`: `.namespaces()`, `.get(ns, key)`, `.getEntry(ns, key)`, `.set(ns, key, val, schema?)`, `.delete(ns, key)`, `.list(ns, opts?)`, `.mset(ns, map)`, `.clearNamespace(ns)`, `.watch(ns, cb, opts?)`, `.of(target)`
- `Dambo.topics`: `.publish(name, payload, opts?)`, `.configure(name, opts)`, `.remove(name)`, `.list(target?)`, `.subscribe(target, name, cb)`
- `Dambo.acl`: `.check(target, resource)`, `.request(target, { resource, level, reason })`, `.list()`, `.set(requester, { resource, level, note? })` *(manage only)*, `.remove(requester, resource)` *(manage only)*, `.onChange(cb)`
- `Dambo.assets`: `.list()`, `.upload(fileOrBlob, { name? })` *(manage only; PNG/APNG/JPG/WebP/GIF verified by magic bytes)*, `.remove(assetId)` *(manage only; bundled `./assets/` presets are read-only)*, `.url(assetOrUrl)` *(strictly isolated per-plugin sandbox in `var/assets/<plugin_id>/`)*
- `Dambo.sessions`: Per-live-session isolated event store (`data/sessions/room_<room_id>_<session_id>.redb`, auto-rolled over on broadcast start). **Recommended entry point: `const session = Dambo.sessions.getCurrent(opts)`**, which returns a unified `LiveSession` handle combining real-time stream + context-bound history queries:
  - **Properties & Readiness**: `session.ready` (Promise), `session.roomId`, `session.roomName`, `session.sessionId`, `session.startedAt`, `session.isLive`, `session.connected`, `session.archived`.
  - **Real-Time Stream (`session.on`)**: `ready`, `room_state`, `reset` (`{ reason: 'live' | 'new' | 'clear' | 'room_switch', room_id, session_id }`), `event`, and per-kind shortcuts (`enter`, `guard_enter`, `chat`, `gift`, `guard`, `superchat`, etc.) — automatically scoped to the active room. Call `session.close()` on unload.
  - **Context-Bound History Queries** *(auto-binds `room_id` & `session_id`; load once on open, keep bounded hot window + in-memory stats during live stream, paginate older history on demand)*:
    - `session.events({ kinds?, uid?, before_ts?, before_id?, limit?, session_id? })`
    - `session.gifts({ kind?, before_ts?, before_id?, limit?, min_price_cny?, show_free_gift?, include_summary?, session_id? })`
    - `session.upsertGift(payload)` *(in-place SC `is_read` toggle or combo upsert)*
    - `session.enters({ before_ts?, before_id?, limit?, include_buckets?, window_ms?, session_id? })`
  - **Lifecycle Actions** *(manage/admin)*: `session.startNew()` (archive + open fresh `.redb` + broadcast `reset`), `session.clear()` (wipe current `.redb` + broadcast `reset`).

---

## 7. Standard HTML Skeleton & Self-Verification Checklist

### 7.1 Standard `display.html` Skeleton

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <base href="/<plugin-name>/" />
  <title>Plugin Title</title>
  <link rel="stylesheet" href="./plugin.css" />
</head>
<body>
  <main id="app" class="app"></main>
  <script src="/sdk/dambo.js"></script>
  <script src="./plugin.js"></script>
</body>
</html>
```

> Custom `settings.html` MUST omit `<meta name="referrer" content="no-referrer">`, use `<base href="/<plugin-name>/">` with `./manage.css` & `./manage.js`, load `<script src="/sdk/dambo.js"></script>` first, and wire `Dambo.preset` for Preset configuration.

### 7.2 Mandatory Pre-Delivery Checklist

1. `<plugin-name>` matches `^[A-Za-z0-9_-]{1,64}$` and is not `ws`, `api`, `sdk`, or `admin`.
2. `display.html` contains `<meta name="referrer" content="no-referrer">` and `<base href="/<plugin-name>/">`; custom `settings.html` (if any) does **not** contain `no-referrer`.
3. `<script src="/sdk/dambo.js"></script>` is synchronous and precedes all plugin scripts; all local CSS/JS/assets use `./` relative paths; zero hardcoded hosts/ports.
4. Zero `.innerHTML` / `outerHTML` / `insertAdjacentHTML` across all generated files.
5. `plugin.json` is valid JSON, has no `permissions` field, declares typed `defaults` + inferred `exports` (`variables` / `topics`), and custom `settings.html` (if any) supports Preset switching (`Dambo.preset.*`) & `Dambo.preset.appendToUrl()`.
6. `display.html` / `input.html` / `control.html` remain pure transparent (auto-getting `html.dambo-web-fallback` in normal browsers), zero-click auto-starting, and keep top corners clear of Desktop control capsules.
