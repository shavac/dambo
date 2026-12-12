(() => {
  // Only mount desktop overlay controls in the top-level window, never inside child iframes (e.g. /canvas/)
  if (window.self !== window.top) return;
  if (window.__DAMBO_OVERLAY_CTRL__) return;
  window.__DAMBO_OVERLAY_CTRL__ = true;

  const DRAG_TITLE = __DAMBO_DRAG_TITLE__;
  const SETTINGS_TITLE = __DAMBO_SETTINGS_TITLE__;
  const PIN_TITLE = __DAMBO_PIN_TITLE__;
  const UNPIN_TITLE = __DAMBO_UNPIN_TITLE__;
  const PASSTHROUGH_TITLE = __DAMBO_PASSTHROUGH_TITLE__;
  const UNPASSTHROUGH_TITLE = __DAMBO_UNPASSTHROUGH_TITLE__;
  const CLOSE_TITLE = __DAMBO_CLOSE_TITLE__;
  const INITIAL_PLUGIN_TITLE = __DAMBO_PLUGIN_TITLE__;
  const INITIAL_SCENE_LABEL = __DAMBO_SCENE_LABEL__;
  const INITIAL_SCENE_COLOR = __DAMBO_SCENE_COLOR__;
  const INITIAL_LOCALE = __DAMBO_LOCALE__;

  function invokeRaw(cmd, args) {
    return window.__TAURI_INTERNALS__?.invoke?.(cmd, args);
  }

  function invokeOverlayCmd(cmd, args) {
    if (cmd === 'get_overlay_state') {
      return invokeRaw('plugin:dambo-overlay|get_overlay_state');
    }
    if (cmd === 'set_always_on_top') {
      return invokeRaw('plugin:dambo-overlay|set_always_on_top', { enabled: Boolean(args?.enabled) });
    }
    if (cmd === 'set_passthrough') {
      return invokeRaw('plugin:dambo-overlay|set_passthrough', { enabled: Boolean(args?.enabled) });
    }
    if (cmd === 'open_manage') {
      return invokeRaw('plugin:dambo-overlay|open_manage');
    }
    if (cmd === 'set_interacting') {
      return invokeRaw('plugin:dambo-overlay|set_interacting', {
        active: Boolean(args?.active),
        touch: Boolean(args?.touch),
      });
    }
    if (cmd === 'get_overlay_meta') {
      return invokeRaw('plugin:dambo-overlay|get_overlay_meta');
    }
  }

  function invokeWindowCmd(cmd, arg) {
    const api = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cmd === 'start_dragging') {
      if (api && typeof api.startDragging === 'function') {
        return api.startDragging().catch(() => invokeRaw('plugin:window|start_dragging'));
      }
      return invokeRaw('plugin:window|start_dragging');
    }
    if (cmd === 'start_resize_dragging') {
      if (api && typeof api.startResizeDragging === 'function') {
        return api.startResizeDragging(arg).catch(() => invokeRaw('plugin:window|start_resize_dragging', { value: arg }));
      }
      return invokeRaw('plugin:window|start_resize_dragging', { value: arg });
    }
    if (cmd === 'outer_position') {
      if (api && typeof api.outerPosition === 'function') {
        return api.outerPosition().catch(() => invokeRaw('plugin:window|outer_position'));
      }
      return invokeRaw('plugin:window|outer_position');
    }
    if (cmd === 'scale_factor') {
      if (api && typeof api.scaleFactor === 'function') {
        return api.scaleFactor().catch(() => invokeRaw('plugin:window|scale_factor'));
      }
      return invokeRaw('plugin:window|scale_factor');
    }
    if (cmd === 'set_position') {
      const x = Math.round(arg.x);
      const y = Math.round(arg.y);
      const PhysicalPositionCtor = window.__TAURI__?.window?.PhysicalPosition || window.__TAURI__?.dpi?.PhysicalPosition;
      if (api && typeof api.setPosition === 'function' && PhysicalPositionCtor) {
        return api.setPosition(new PhysicalPositionCtor(x, y)).catch(() =>
          invokeRaw('plugin:window|set_position', { value: { Physical: { x, y } } })
        );
      }
      return invokeRaw('plugin:window|set_position', { value: { Physical: { x, y } } });
    }
    if (cmd === 'close') {
      if (api && typeof api.close === 'function') {
        return api.close().catch(() => {
          if (typeof api.destroy === 'function') return api.destroy();
          return invokeRaw('plugin:window|close');
        });
      }
      const p = invokeRaw('plugin:window|close');
      if (p && typeof p.catch === 'function') {
        return p.catch(() => invokeRaw('plugin:window|destroy'));
      }
      return p;
    }
  }

  function triggerDrag(onDone) {
    Promise.resolve(invokeOverlayCmd('set_interacting', { active: true, touch: false })).catch(() => {});
    Promise.resolve(invokeWindowCmd('start_dragging'))
      .catch((err) => {
        console.error('[dambo overlay] drag failed:', err);
      })
      .finally(() => {
        if (typeof onDone === 'function') onDone();
        Promise.resolve(invokeOverlayCmd('set_interacting', { active: false, touch: false })).catch(() => {});
      });
  }

  function triggerResize(direction) {
    Promise.resolve(invokeOverlayCmd('set_interacting', { active: true, touch: false })).catch(() => {});
    Promise.resolve(invokeWindowCmd('start_resize_dragging', direction))
      .catch((err) => {
        console.error('[dambo overlay] resize failed:', err);
      })
      .finally(() => {
        Promise.resolve(invokeOverlayCmd('set_interacting', { active: false, touch: false })).catch(() => {});
      });
  }

  function triggerOpenManage() {
    Promise.resolve(invokeOverlayCmd('open_manage')).catch((err) => {
      console.error('[dambo overlay] open_manage failed:', err);
    });
  }

  function triggerClose() {
    Promise.resolve(invokeWindowCmd('close')).catch((err) => {
      console.error('[dambo overlay] close failed:', err);
    });
  }

  function mount() {
    if (document.getElementById('dambo-overlay-host')) return;
    const host = document.createElement('div');
    host.id = 'dambo-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;background:transparent;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .dambo-root {
          position: fixed;
          inset: 0;
          pointer-events: none;
          user-select: none;
          -webkit-user-select: none;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .dambo-frame {
          position: fixed;
          inset: 0;
          border: 1.5px dashed rgba(255, 255, 255, 0.34);
          border-radius: 10px;
          box-sizing: border-box;
          pointer-events: none;
          opacity: 0;
          transition: opacity 0.16s ease;
        }
        .dambo-resize {
          position: fixed;
          pointer-events: auto;
          background: transparent;
          touch-action: none;
          z-index: 4;
          transition: background-color 0.14s ease, box-shadow 0.14s ease;
        }
        .dambo-resize:hover {
          background: rgba(56, 189, 248, 0.24);
        }
        .dambo-resize-n { top: 0; left: 22px; right: 22px; height: 14px; cursor: ns-resize; z-index: 5; border-radius: 0 0 6px 6px; }
        .dambo-resize-s { bottom: 0; left: 22px; right: 22px; height: 14px; cursor: ns-resize; border-radius: 6px 6px 0 0; }
        .dambo-resize-w { left: 0; top: 22px; bottom: 22px; width: 14px; cursor: ew-resize; border-radius: 0 6px 6px 0; }
        .dambo-resize-e { right: 0; top: 22px; bottom: 22px; width: 14px; cursor: ew-resize; border-radius: 6px 0 0 6px; }
        .dambo-resize-nw { top: 0; left: 0; width: 22px; height: 22px; cursor: nwse-resize; z-index: 6; border-radius: 10px 0 8px 0; }
        .dambo-resize-ne { top: 0; right: 0; width: 22px; height: 22px; cursor: nesw-resize; z-index: 6; border-radius: 0 10px 0 8px; }
        .dambo-resize-sw { bottom: 0; left: 0; width: 22px; height: 22px; cursor: nesw-resize; z-index: 6; border-radius: 0 8px 0 10px; }
        .dambo-resize-se { bottom: 0; right: 0; width: 22px; height: 22px; cursor: nwse-resize; z-index: 6; border-radius: 8px 0 10px 0; }
        .dambo-resize-nw:hover, .dambo-resize-ne:hover, .dambo-resize-sw:hover, .dambo-resize-se:hover {
          background: rgba(56, 189, 248, 0.36);
          box-shadow: inset 0 0 0 2px rgba(125, 211, 252, 0.85);
        }
        .dambo-topbar {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 42px;
          box-sizing: border-box;
          padding: 7px 8px 5px 12px;
          border-radius: 10px 10px 0 0;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          background: transparent;
          pointer-events: none;
          touch-action: none;
          cursor: move;
          opacity: 0;
          z-index: 3;
          transition: opacity 0.16s ease, background 0.14s ease;
        }
        .dambo-root.visible .dambo-frame {
          opacity: 1;
        }
        .dambo-root.visible .dambo-topbar {
          opacity: 1;
          pointer-events: auto;
        }
        .dambo-root.visible .dambo-topbar:hover,
        .dambo-root.topbar-hot .dambo-topbar {
          background: rgba(255, 255, 255, 0.08);
        }
        .dambo-root.visible .dambo-topbar.dragging,
        .dambo-root.visible .dambo-topbar:active {
          background: rgba(255, 255, 255, 0.14);
          cursor: move;
        }
        .dambo-meta {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
          flex: 1 1 auto;
          pointer-events: none;
          overflow: hidden;
        }
        .dambo-title {
          font-size: 11.5px;
          font-weight: 600;
          color: rgba(248, 250, 252, 0.9);
          text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .dambo-scene-tag {
          flex-shrink: 0;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 10px;
          font-weight: 600;
          line-height: 1;
          padding: 3px 7px;
          border-radius: 9999px;
          background: rgba(15, 23, 42, 0.76);
          border: 1px solid rgba(255, 255, 255, 0.18);
          color: rgba(248, 250, 252, 0.94);
          white-space: nowrap;
        }
        .dambo-scene-tag.has-color {
          border: 1.5px solid var(--dambo-scene-color);
          box-shadow: 0 0 8px rgba(var(--dambo-scene-rgb), 0.36);
        }
        .dambo-scene-tag.has-color::before {
          content: "";
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--dambo-scene-color);
          box-shadow: 0 0 6px rgba(var(--dambo-scene-rgb), 0.75);
          flex-shrink: 0;
        }
        .dambo-scene-signal {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 4px;
          pointer-events: none;
          z-index: 4;
          opacity: 0;
          background: var(--dambo-scene-color, transparent);
        }
        .dambo-scene-signal.pulse {
          animation: dambo-overlay-scene-pulse 0.8s ease-out forwards;
        }
        @keyframes dambo-overlay-scene-pulse {
          0% { opacity: 0.95; box-shadow: 0 0 12px 2px rgba(var(--dambo-scene-rgb), 0.85); }
          55% { opacity: 0.85; box-shadow: 0 0 16px 3px rgba(var(--dambo-scene-rgb), 0.6); }
          100% { opacity: 0; box-shadow: 0 0 0 0 rgba(var(--dambo-scene-rgb), 0); }
        }
        .dambo-topbar.scene-pulse {
          animation: dambo-topbar-glow 0.8s ease-out;
        }
        @keyframes dambo-topbar-glow {
          0% { box-shadow: inset 0 2px 0 var(--dambo-scene-color), 0 0 14px rgba(var(--dambo-scene-rgb), 0.55); }
          100% { box-shadow: inset 0 0 0 transparent, 0 0 0 transparent; }
        }
        .dambo-scene-tag.hidden,
        .dambo-title.hidden {
          display: none;
        }
        .dambo-actions {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          flex-shrink: 0;
          cursor: default;
        }
        .dambo-btn {
          width: 26px;
          height: 26px;
          padding: 0;
          margin: 0;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 9999px;
          background: rgba(18, 20, 26, 0.72);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          color: rgba(245, 247, 250, 0.92);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: default;
          touch-action: manipulation;
          transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
        }
        .dambo-btn svg {
          pointer-events: none;
        }
        .dambo-btn:hover {
          background: rgba(30, 34, 44, 0.92);
          border-color: rgba(255, 255, 255, 0.28);
          color: #ffffff;
        }
        .dambo-pin .dambo-pin-icon {
          transition: transform 0.16s ease, opacity 0.16s ease;
        }
        .dambo-pin:not(.pinned) {
          color: rgba(245, 247, 250, 0.68);
        }
        .dambo-pin:not(.pinned) .dambo-pin-icon {
          transform: rotate(45deg);
        }
        .dambo-pin.pinned {
          color: #38bdf8;
          background: rgba(14, 116, 144, 0.45);
          border-color: rgba(56, 189, 248, 0.55);
        }
        .dambo-pin.pinned:hover {
          background: rgba(14, 116, 144, 0.62);
          color: #7dd3fc;
        }
        .dambo-pin.pinned .dambo-pin-icon {
          transform: rotate(0deg);
        }
        .dambo-passthrough:not(.active) {
          color: rgba(245, 247, 250, 0.68);
        }
        .dambo-passthrough.active {
          color: #c4b5fd;
          background: rgba(124, 58, 237, 0.45);
          border-color: rgba(167, 139, 250, 0.62);
        }
        .dambo-passthrough.active:hover {
          background: rgba(124, 58, 237, 0.64);
          color: #ede9fe;
        }
        .dambo-close:hover {
          background: rgba(239, 68, 68, 0.88);
          border-color: rgba(248, 113, 113, 0.75);
          color: #ffffff;
        }
      </style>
      <div id="dambo-root" class="dambo-root">
        <div id="dambo-scene-signal" class="dambo-scene-signal"></div>
        <div class="dambo-frame"></div>
        <div class="dambo-resize dambo-resize-n" data-resize="North"></div>
        <div class="dambo-resize dambo-resize-s" data-resize="South"></div>
        <div class="dambo-resize dambo-resize-w" data-resize="West"></div>
        <div class="dambo-resize dambo-resize-e" data-resize="East"></div>
        <div class="dambo-resize dambo-resize-nw" data-resize="NorthWest"></div>
        <div class="dambo-resize dambo-resize-ne" data-resize="NorthEast"></div>
        <div class="dambo-resize dambo-resize-sw" data-resize="SouthWest"></div>
        <div class="dambo-resize dambo-resize-se" data-resize="SouthEast"></div>
        <div id="dambo-topbar" class="dambo-topbar">
          <div class="dambo-meta">
            <span id="dambo-plugin-title" class="dambo-title"></span>
            <span id="dambo-scene-tag" class="dambo-scene-tag hidden"></span>
          </div>
          <div id="dambo-actions" class="dambo-actions">
            <button type="button" id="dambo-pin-btn" class="dambo-btn dambo-pin" aria-pressed="false">
              <svg class="dambo-pin-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="12" y1="17" x2="12" y2="22" />
                <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" />
              </svg>
            </button>
            <button type="button" id="dambo-passthrough-btn" class="dambo-btn dambo-passthrough" aria-pressed="false">
              <svg class="dambo-passthrough-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m4 4 7.07 17 2.51-7.39L21 11.07z" />
              </svg>
            </button>
            <button type="button" id="dambo-settings-btn" class="dambo-btn dambo-settings">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
            <button type="button" id="dambo-close-btn" class="dambo-btn dambo-close">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;

    const rootEl = shadow.getElementById('dambo-root');
    const signalEl = shadow.getElementById('dambo-scene-signal');
    const topBarEl = shadow.getElementById('dambo-topbar');
    const titleEl = shadow.getElementById('dambo-plugin-title');
    const sceneTagEl = shadow.getElementById('dambo-scene-tag');
    const pinBtn = shadow.getElementById('dambo-pin-btn');
    const passthroughBtn = shadow.getElementById('dambo-passthrough-btn');
    const settingsBtn = shadow.getElementById('dambo-settings-btn');
    const closeBtn = shadow.getElementById('dambo-close-btn');
    const resizeHandles = shadow.querySelectorAll('.dambo-resize');

    topBarEl.title = DRAG_TITLE;
    settingsBtn.title = SETTINGS_TITLE;
    settingsBtn.setAttribute('aria-label', SETTINGS_TITLE);
    closeBtn.title = CLOSE_TITLE;
    closeBtn.setAttribute('aria-label', CLOSE_TITLE);

    let lastRenderedSceneSig = '';
    const parseHexRgb = (hex) => {
      if (typeof hex !== 'string') return null;
      const s = hex.trim();
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s)) return null;
      const full = s.length === 4 ? s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s.slice(1);
      return {
        hex: '#' + full.toLowerCase(),
        rgb: parseInt(full.slice(0, 2), 16) + ', ' + parseInt(full.slice(2, 4), 16) + ', ' + parseInt(full.slice(4, 6), 16),
      };
    };

    const triggerScenePulse = () => {
      if (signalEl) {
        signalEl.classList.remove('pulse');
        void signalEl.offsetWidth;
        signalEl.classList.add('pulse');
      }
      topBarEl.classList.remove('scene-pulse');
      void topBarEl.offsetWidth;
      topBarEl.classList.add('scene-pulse');
    };

    const renderMeta = (meta, allowPulse) => {
      const title = typeof meta?.plugin_title === 'string' ? meta.plugin_title.trim() : '';
      const scene = typeof meta?.scene_label === 'string' ? meta.scene_label.trim() : '';
      const parsedColor = parseHexRgb(meta?.scene_color);
      if (typeof meta?.locale === 'string' && meta.locale.trim()) {
        const loc = meta.locale.trim();
        if (document.documentElement.dataset.damboLocale !== loc) {
          document.documentElement.dataset.damboLocale = loc;
          try {
            window.dispatchEvent(new CustomEvent('dambo-locale-changed', { detail: { locale: loc } }));
          } catch (_) {}
        }
      }
      titleEl.textContent = title;
      titleEl.classList.toggle('hidden', !title);
      sceneTagEl.textContent = scene;
      sceneTagEl.classList.toggle('hidden', !scene);
      if (parsedColor) {
        rootEl.style.setProperty('--dambo-scene-color', parsedColor.hex);
        rootEl.style.setProperty('--dambo-scene-rgb', parsedColor.rgb);
        sceneTagEl.classList.add('has-color');
      } else {
        rootEl.style.removeProperty('--dambo-scene-color');
        rootEl.style.removeProperty('--dambo-scene-rgb');
        sceneTagEl.classList.remove('has-color');
      }
      const nextSig = scene + '|' + (parsedColor ? parsedColor.hex : '');
      if (allowPulse && parsedColor && lastRenderedSceneSig && nextSig !== lastRenderedSceneSig) {
        triggerScenePulse();
      }
      lastRenderedSceneSig = nextSig;
    };
    renderMeta({ plugin_title: INITIAL_PLUGIN_TITLE, scene_label: INITIAL_SCENE_LABEL, scene_color: INITIAL_SCENE_COLOR, locale: INITIAL_LOCALE }, false);

    Promise.resolve(invokeOverlayCmd('get_overlay_meta'))
      .then((meta) => {
        if (meta && typeof meta === 'object') {
          renderMeta(meta, false);
        }
      })
      .catch(() => {});

    host.addEventListener('dambo-overlay-meta', (ev) => {
      if (ev?.detail && typeof ev.detail === 'object') {
        renderMeta(ev.detail, true);
      }
    });

    let isPinned = false;
    let isPassthrough = false;
    let hotzoneActive = false;

    let touchHideTimer = null;
    const clearHideTimer = () => {
      if (touchHideTimer !== null) {
        clearTimeout(touchHideTimer);
        touchHideTimer = null;
      }
    };
    const showControls = (autoHideMs) => {
      rootEl.classList.add('visible');
      clearHideTimer();
      if (autoHideMs && autoHideMs > 0) {
        touchHideTimer = setTimeout(() => {
          rootEl.classList.remove('visible');
          rootEl.classList.remove('topbar-hot');
          touchHideTimer = null;
        }, autoHideMs);
      }
    };
    const hideControls = () => {
      clearHideTimer();
      rootEl.classList.remove('visible');
      rootEl.classList.remove('topbar-hot');
      topBarEl.classList.remove('dragging');
    };

    const renderOverlayState = (state) => {
      const pinned = Boolean(state && typeof state === 'object' ? state.pinned : false);
      const passthrough = Boolean(state && typeof state === 'object' ? state.passthrough : false);
      isPinned = pinned;
      isPassthrough = passthrough;

      pinBtn.classList.toggle('pinned', isPinned);
      const pinTitle = isPinned ? UNPIN_TITLE : PIN_TITLE;
      pinBtn.title = pinTitle;
      pinBtn.setAttribute('aria-label', pinTitle);
      pinBtn.setAttribute('aria-pressed', String(isPinned));

      passthroughBtn.classList.toggle('active', isPassthrough);
      const ptTitle = isPassthrough ? UNPASSTHROUGH_TITLE : PASSTHROUGH_TITLE;
      passthroughBtn.title = ptTitle;
      passthroughBtn.setAttribute('aria-label', ptTitle);
      passthroughBtn.setAttribute('aria-pressed', String(isPassthrough));

      if (!isPassthrough) {
        rootEl.classList.remove('topbar-hot');
      } else if (!hotzoneActive) {
        hideControls();
      }
    };
    renderOverlayState({ pinned: false, passthrough: false });

    Promise.resolve(invokeOverlayCmd('get_overlay_state'))
      .then((state) => {
        if (state && typeof state === 'object') {
          renderOverlayState(state);
        }
      })
      .catch(() => {});

    host.addEventListener('dambo-hotzone', (ev) => {
      hotzoneActive = Boolean(ev?.detail?.active);
      const inTopBar = Boolean(ev?.detail?.inTopBar);
      if (!isPassthrough) return;
      if (hotzoneActive) {
        showControls(0);
        rootEl.classList.toggle('topbar-hot', inTopBar);
      } else {
        hideControls();
      }
    });

    let activeTouchDrag = null;
    const stopTouchDrag = (keepVisible) => {
      if (!activeTouchDrag) return;
      const drag = activeTouchDrag;
      activeTouchDrag = null;
      topBarEl.classList.remove('dragging');
      if (drag.rafId !== null) {
        cancelAnimationFrame(drag.rafId);
      }
      window.removeEventListener('pointermove', drag.onMove);
      window.removeEventListener('pointerup', drag.onEnd);
      window.removeEventListener('pointercancel', drag.onEnd);
      topBarEl.removeEventListener('lostpointercapture', drag.onEnd);
      try {
        if (topBarEl.hasPointerCapture?.(drag.pointerId)) {
          topBarEl.releasePointerCapture(drag.pointerId);
        }
      } catch (_) {}
      Promise.resolve(invokeOverlayCmd('set_interacting', { active: false, touch: true })).catch(() => {});
      if (keepVisible && !isPassthrough) {
        showControls(4000);
      }
    };

    const startTouchDrag = (startEvent) => {
      stopTouchDrag(false);
      showControls(0);
      topBarEl.classList.add('dragging');
      Promise.resolve(invokeOverlayCmd('set_interacting', { active: true, touch: true })).catch(() => {});

      const pointerId = startEvent.pointerId;
      const startScreenX = startEvent.screenX;
      const startScreenY = startEvent.screenY;
      let latestDx = 0;
      let latestDy = 0;
      let lastSentDx = 0;
      let lastSentDy = 0;
      let dirty = false;
      let inFlight = false;
      let rafId = null;

      try {
        topBarEl.setPointerCapture(pointerId);
      } catch (_) {}

      const initPromise = Promise.all([
        Promise.resolve(invokeWindowCmd('outer_position')),
        Promise.resolve(invokeWindowCmd('scale_factor')),
      ]).catch((err) => {
        console.error('[dambo overlay] failed to read window origin:', err);
        return null;
      });

      const pumpMove = async () => {
        if (inFlight || !dirty) return;
        inFlight = true;
        try {
          const info = await initPromise;
          if (!info || !info[0]) return;
          const origin = info[0];
          const scale = Number(info[1]) > 0 ? Number(info[1]) : (window.devicePixelRatio || 1);
          while (dirty) {
            dirty = false;
            const dx = latestDx;
            const dy = latestDy;
            if (dx === lastSentDx && dy === lastSentDy) continue;
            lastSentDx = dx;
            lastSentDy = dy;
            try {
              await invokeWindowCmd('set_position', {
                x: origin.x + dx * scale,
                y: origin.y + dy * scale,
              });
            } catch (err) {
              console.error('[dambo overlay] set_position failed:', err);
            }
          }
        } finally {
          inFlight = false;
          if (dirty) {
            pumpMove();
          }
        }
      };

      const flushMove = () => {
        rafId = null;
        if (activeTouchDrag) {
          activeTouchDrag.rafId = null;
        }
        pumpMove();
      };

      const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.screenX - startScreenX;
        const dy = ev.screenY - startScreenY;
        if (dx === latestDx && dy === latestDy) return;
        latestDx = dx;
        latestDy = dy;
        dirty = true;
        if (rafId === null && !inFlight) {
          rafId = requestAnimationFrame(flushMove);
          if (activeTouchDrag) {
            activeTouchDrag.rafId = rafId;
          }
        }
      };

      const onEnd = (ev) => {
        if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
        if (dirty) {
          pumpMove();
        }
        stopTouchDrag(true);
      };

      activeTouchDrag = {
        pointerId,
        onMove,
        onEnd,
        rafId: null,
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
      topBarEl.addEventListener('lostpointercapture', onEnd);
    };

    const onPointerEnter = (e) => {
      if (isPassthrough) return;
      if (e.pointerType === 'mouse' || !e.pointerType) {
        showControls(0);
      }
    };
    const onPointerDownWindow = (e) => {
      if (isPassthrough) return;
      if (e.pointerType && e.pointerType !== 'mouse') {
        showControls(activeTouchDrag ? 0 : 4000);
      }
    };

    document.addEventListener('pointerenter', onPointerEnter, true);
    document.addEventListener('pointermove', onPointerEnter, true);
    document.addEventListener('pointerdown', onPointerDownWindow, true);
    document.documentElement.addEventListener('pointerleave', (e) => {
      if (isPassthrough) return;
      if (e.pointerType === 'mouse' || !e.pointerType) hideControls();
    });
    document.documentElement.addEventListener('mouseleave', () => {
      if (isPassthrough) return;
      hideControls();
    });
    window.addEventListener('blur', () => {
      stopTouchDrag(false);
      topBarEl.classList.remove('dragging');
      if (!isPassthrough) {
        hideControls();
      }
    });

    topBarEl.addEventListener('pointerenter', () => {
      if (!isPassthrough || hotzoneActive) {
        showControls(0);
      }
    });

    resizeHandles.forEach((handle) => {
      const dir = handle.getAttribute('data-resize');
      if (!dir) return;
      handle.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        triggerResize(dir);
      });
    });

    topBarEl.addEventListener('pointerdown', (e) => {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      if (e.pointerType === 'mouse') {
        topBarEl.classList.add('dragging');
        const clearDrag = () => topBarEl.classList.remove('dragging');
        window.addEventListener('pointerup', clearDrag, { once: true });
        triggerDrag(clearDrag);
        return;
      }
      startTouchDrag(e);
    });

    const stopBubble = (e) => {
      e.stopPropagation();
    };

    pinBtn.addEventListener('pointerdown', stopBubble);
    pinBtn.addEventListener('mousedown', stopBubble);
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const next = !isPinned;
      Promise.resolve(invokeOverlayCmd('set_always_on_top', { enabled: next }))
        .then((state) => {
          const resolved =
            state && typeof state === 'object' ? state : { pinned: next, passthrough: isPassthrough };
          renderOverlayState(resolved);
          if (resolved.passthrough) {
            hotzoneActive = true;
            showControls(0);
            rootEl.classList.add('topbar-hot');
          } else if (e.pointerType && e.pointerType !== 'mouse') {
            showControls(4000);
          } else {
            showControls(0);
          }
        })
        .catch((err) => {
          console.error('[dambo overlay] set_always_on_top failed:', err);
        });
    });

    passthroughBtn.addEventListener('pointerdown', stopBubble);
    passthroughBtn.addEventListener('mousedown', stopBubble);
    passthroughBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const next = !isPassthrough;
      Promise.resolve(invokeOverlayCmd('set_passthrough', { enabled: next }))
        .then((state) => {
          const resolved =
            state && typeof state === 'object' ? state : { pinned: isPinned, passthrough: false };
          hotzoneActive = Boolean(resolved.passthrough);
          renderOverlayState(resolved);
          if (resolved.passthrough) {
            showControls(0);
            rootEl.classList.add('topbar-hot');
          } else if (e.pointerType && e.pointerType !== 'mouse') {
            showControls(4000);
          } else {
            showControls(0);
          }
        })
        .catch((err) => {
          console.error('[dambo overlay] set_passthrough failed:', err);
        });
    });

    settingsBtn.addEventListener('pointerdown', stopBubble);
    settingsBtn.addEventListener('mousedown', stopBubble);
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      triggerOpenManage();
    });

    closeBtn.addEventListener('pointerdown', stopBubble);
    closeBtn.addEventListener('mousedown', stopBubble);
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      triggerClose();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') triggerClose();
    }, true);

    (document.documentElement || document.body).appendChild(host);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
