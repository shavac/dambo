(() => {
  if (window.self !== window.top || window.__DAMBO_OVERLAY_CTRL__) return;
  window.__DAMBO_OVERLAY_CTRL__ = true;

  const INIT = window.__DAMBO_OVERLAY_INIT__ || {};
  const T = INIT.titles || {};
  const invokeRaw = (cmd, args) => window.__TAURI_INTERNALS__?.invoke?.(cmd, args);
  const ov = (cmd, args) => Promise.resolve(invokeRaw(`plugin:dambo-overlay|${cmd}`, args));
  const winApi = () => window.__TAURI__?.window?.getCurrentWindow?.();
  const winCmd = (fn, raw, arg, rawArgs) => {
    const api = winApi();
    const call = api && typeof api[fn] === 'function' ? api[fn](arg) : null;
    return Promise.resolve(
      call ? call.catch(() => invokeRaw(`plugin:window|${raw}`, rawArgs)) : invokeRaw(`plugin:window|${raw}`, rawArgs),
    );
  };
  const setWinPos = (x, y) => {
    const rx = Math.round(x), ry = Math.round(y), api = winApi();
    const Ctor = window.__TAURI__?.window?.PhysicalPosition || window.__TAURI__?.dpi?.PhysicalPosition;
    const raw = () => invokeRaw('plugin:window|set_position', { value: { Physical: { x: rx, y: ry } } });
    return Promise.resolve(api?.setPosition && Ctor ? api.setPosition(new Ctor(rx, ry)).catch(raw) : raw());
  };
  const closeWin = () => {
    const api = winApi();
    if (api?.close) return api.close().catch(() => (api.destroy ? api.destroy() : invokeRaw('plugin:window|close')));
    return Promise.resolve(invokeRaw('plugin:window|close')).catch(() => invokeRaw('plugin:window|destroy'));
  };
  const withInteract = (promise, onDone) => {
    ov('set_interacting', { active: true, touch: false }).catch(() => {});
    promise
      .catch((err) => console.error('[dambo overlay] window action failed:', err))
      .finally(() => {
        if (onDone) onDone();
        ov('set_interacting', { active: false, touch: false }).catch(() => {});
      });
  };
  const svg = (cls, body) =>
    `<svg${cls ? ` class="${cls}"` : ''} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

  function mount() {
    if (document.getElementById('dambo-overlay-host')) return;
    const host = document.createElement('div');
    host.id = 'dambo-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;background:transparent;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
.dambo-root{position:fixed;inset:0;pointer-events:none;user-select:none;-webkit-user-select:none;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif}
.dambo-frame{position:fixed;inset:0;border:1.5px dashed rgba(255,255,255,.34);border-radius:10px;box-sizing:border-box;pointer-events:none;opacity:0;transition:opacity .16s ease}
.dambo-resize{position:fixed;pointer-events:auto;background:transparent;touch-action:none;z-index:4;transition:background-color .14s ease,box-shadow .14s ease}
.dambo-resize:hover{background:rgba(56,189,248,.24)}
.dambo-resize-n{top:0;left:22px;right:22px;height:14px;cursor:ns-resize;z-index:5;border-radius:0 0 6px 6px}
.dambo-resize-s{bottom:0;left:22px;right:22px;height:14px;cursor:ns-resize;border-radius:6px 6px 0 0}
.dambo-resize-w{left:0;top:22px;bottom:22px;width:14px;cursor:ew-resize;border-radius:0 6px 6px 0}
.dambo-resize-e{right:0;top:22px;bottom:22px;width:14px;cursor:ew-resize;border-radius:6px 0 0 6px}
.dambo-resize-nw{top:0;left:0;width:22px;height:22px;cursor:nwse-resize;z-index:6;border-radius:10px 0 8px 0}
.dambo-resize-ne{top:0;right:0;width:22px;height:22px;cursor:nesw-resize;z-index:6;border-radius:0 10px 0 8px}
.dambo-resize-sw{bottom:0;left:0;width:22px;height:22px;cursor:nesw-resize;z-index:6;border-radius:0 8px 0 10px}
.dambo-resize-se{bottom:0;right:0;width:22px;height:22px;cursor:nwse-resize;z-index:6;border-radius:8px 0 10px 0}
.dambo-resize-nw:hover,.dambo-resize-ne:hover,.dambo-resize-sw:hover,.dambo-resize-se:hover{background:rgba(56,189,248,.36);box-shadow:inset 0 0 0 2px rgba(125,211,252,.85)}
.dambo-topbar{position:fixed;top:0;left:0;right:0;height:42px;box-sizing:border-box;padding:7px 8px 5px 12px;border-radius:10px 10px 0 0;display:flex;align-items:center;justify-content:space-between;gap:8px;background:transparent;pointer-events:none;touch-action:none;cursor:move;opacity:0;z-index:3;transition:opacity .16s ease,background .14s ease}
.dambo-root.visible .dambo-frame{opacity:1}
.dambo-root.visible .dambo-topbar{opacity:1;pointer-events:auto}
.dambo-root.visible .dambo-topbar:hover,.dambo-root.topbar-hot .dambo-topbar{background:rgba(255,255,255,.08)}
.dambo-root.visible .dambo-topbar.dragging,.dambo-root.visible .dambo-topbar:active{background:rgba(255,255,255,.14);cursor:move}
.dambo-meta{display:inline-flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto;pointer-events:none;overflow:hidden}
.dambo-title{font-size:11.5px;font-weight:600;color:rgba(248,250,252,.9);text-shadow:0 1px 3px rgba(0,0,0,.85);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dambo-scene-tag{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:600;line-height:1;padding:3px 7px;border-radius:9999px;background:rgba(15,23,42,.76);border:1px solid rgba(255,255,255,.18);color:rgba(248,250,252,.94);white-space:nowrap}
.dambo-scene-tag.has-color{border:1.5px solid var(--dambo-scene-color);box-shadow:0 0 8px rgba(var(--dambo-scene-rgb),.36)}
.dambo-scene-tag.has-color::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--dambo-scene-color);box-shadow:0 0 6px rgba(var(--dambo-scene-rgb),.75);flex-shrink:0}
.dambo-scene-signal{position:fixed;top:0;left:0;right:0;height:4px;pointer-events:none;z-index:4;opacity:0;background:var(--dambo-scene-color,transparent)}
.dambo-scene-signal.pulse{animation:dambo-overlay-scene-pulse .8s ease-out forwards}
@keyframes dambo-overlay-scene-pulse{0%{opacity:.95;box-shadow:0 0 12px 2px rgba(var(--dambo-scene-rgb),.85)}55%{opacity:.85;box-shadow:0 0 16px 3px rgba(var(--dambo-scene-rgb),.6)}100%{opacity:0;box-shadow:0 0 0 0 rgba(var(--dambo-scene-rgb),0)}}
.dambo-topbar.scene-pulse{animation:dambo-topbar-glow .8s ease-out}
@keyframes dambo-topbar-glow{0%{box-shadow:inset 0 2px 0 var(--dambo-scene-color),0 0 14px rgba(var(--dambo-scene-rgb),.55)}100%{box-shadow:inset 0 0 0 transparent,0 0 0 transparent}}
.dambo-scene-tag.hidden,.dambo-title.hidden{display:none}
.dambo-actions{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;cursor:default}
.dambo-btn{width:26px;height:26px;padding:0;margin:0;border:1px solid rgba(255,255,255,.16);border-radius:9999px;background:rgba(18,20,26,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:rgba(245,247,250,.92);display:inline-flex;align-items:center;justify-content:center;cursor:default;touch-action:manipulation;transition:background .15s ease,color .15s ease,border-color .15s ease}
.dambo-btn svg{pointer-events:none}
.dambo-btn:hover{background:rgba(30,34,44,.92);border-color:rgba(255,255,255,.28);color:#fff}
.dambo-pin .dambo-pin-icon{transition:transform .16s ease,opacity .16s ease}
.dambo-pin:not(.pinned){color:rgba(245,247,250,.68)}
.dambo-pin:not(.pinned) .dambo-pin-icon{transform:rotate(45deg)}
.dambo-pin.pinned{color:#38bdf8;background:rgba(14,116,144,.45);border-color:rgba(56,189,248,.55)}
.dambo-pin.pinned:hover{background:rgba(14,116,144,.62);color:#7dd3fc}
.dambo-pin.pinned .dambo-pin-icon{transform:rotate(0deg)}
.dambo-passthrough:not(.active){color:rgba(245,247,250,.68)}
.dambo-passthrough.active{color:#c4b5fd;background:rgba(124,58,237,.45);border-color:rgba(167,139,250,.62)}
.dambo-passthrough.active:hover{background:rgba(124,58,237,.64);color:#ede9fe}
.dambo-close:hover{background:rgba(239,68,68,.88);border-color:rgba(248,113,113,.75);color:#fff}
</style>
<div id="dambo-root" class="dambo-root">
  <div id="dambo-scene-signal" class="dambo-scene-signal"></div>
  <div class="dambo-frame"></div>
  ${[
    ['n', 'North'], ['s', 'South'], ['w', 'West'], ['e', 'East'],
    ['nw', 'NorthWest'], ['ne', 'NorthEast'], ['sw', 'SouthWest'], ['se', 'SouthEast'],
  ].map(([k, d]) => `<div class="dambo-resize dambo-resize-${k}" data-resize="${d}"></div>`).join('')}
  <div id="dambo-topbar" class="dambo-topbar">
    <div class="dambo-meta">
      <span id="dambo-plugin-title" class="dambo-title"></span>
      <span id="dambo-scene-tag" class="dambo-scene-tag hidden"></span>
    </div>
    <div id="dambo-actions" class="dambo-actions">
      <button type="button" id="dambo-pin-btn" class="dambo-btn dambo-pin" aria-pressed="false">${svg('dambo-pin-icon', '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>')}</button>
      <button type="button" id="dambo-passthrough-btn" class="dambo-btn dambo-passthrough" aria-pressed="false">${svg('dambo-passthrough-icon', '<path d="m4 4 7.07 17 2.51-7.39L21 11.07z"/>')}</button>
      <button type="button" id="dambo-settings-btn" class="dambo-btn dambo-settings">${svg('', '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>')}</button>
      <button type="button" id="dambo-close-btn" class="dambo-btn dambo-close">${svg('', '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>')}</button>
    </div>
  </div>
</div>`;

    const $ = (id) => shadow.getElementById(id);
    const rootEl = $('dambo-root');
    const signalEl = $('dambo-scene-signal');
    const topBarEl = $('dambo-topbar');
    const titleEl = $('dambo-plugin-title');
    const sceneTagEl = $('dambo-scene-tag');
    const pinBtn = $('dambo-pin-btn');
    const passthroughBtn = $('dambo-passthrough-btn');
    const settingsBtn = $('dambo-settings-btn');
    const closeBtn = $('dambo-close-btn');

    const setLabel = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };
    topBarEl.title = T.drag || 'Drag window';
    setLabel(settingsBtn, T.settings || 'Plugin settings');
    setLabel(closeBtn, T.close || 'Close window (Esc)');

    let lastSceneSig = '';
    const parseHexRgb = (hex) => {
      if (typeof hex !== 'string') return null;
      const s = hex.trim();
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s)) return null;
      const f = s.length === 4 ? s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s.slice(1);
      return { hex: '#' + f.toLowerCase(), rgb: [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)).join(', ') };
    };
    const pulseEl = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

    const renderMeta = (meta, allowPulse) => {
      const title = typeof meta?.plugin_title === 'string' ? meta.plugin_title.trim() : '';
      const scene = typeof meta?.scene_label === 'string' ? meta.scene_label.trim() : '';
      const color = parseHexRgb(meta?.scene_color);
      const loc = typeof meta?.locale === 'string' ? meta.locale.trim() : '';
      if (loc && document.documentElement.dataset.damboLocale !== loc) {
        document.documentElement.dataset.damboLocale = loc;
        try { window.dispatchEvent(new CustomEvent('dambo-locale-changed', { detail: { locale: loc } })); } catch (_) {}
      }
      titleEl.textContent = title;
      titleEl.classList.toggle('hidden', !title);
      sceneTagEl.textContent = scene;
      sceneTagEl.classList.toggle('hidden', !scene);
      sceneTagEl.classList.toggle('has-color', Boolean(color));
      if (color) {
        rootEl.style.setProperty('--dambo-scene-color', color.hex);
        rootEl.style.setProperty('--dambo-scene-rgb', color.rgb);
      } else {
        rootEl.style.removeProperty('--dambo-scene-color');
        rootEl.style.removeProperty('--dambo-scene-rgb');
      }
      const sig = `${scene}|${color ? color.hex : ''}`;
      if (allowPulse && color && lastSceneSig && sig !== lastSceneSig) {
        pulseEl(signalEl, 'pulse');
        pulseEl(topBarEl, 'scene-pulse');
      }
      lastSceneSig = sig;
    };
    renderMeta(INIT, false);
    ov('get_overlay_meta').then((m) => m && typeof m === 'object' && renderMeta(m, false)).catch(() => {});
    host.addEventListener('dambo-overlay-meta', (ev) => ev?.detail && typeof ev.detail === 'object' && renderMeta(ev.detail, true));

    let isPinned = false, isPassthrough = false, hotzoneActive = false, touchHideTimer = null;
    const clearHideTimer = () => { if (touchHideTimer !== null) { clearTimeout(touchHideTimer); touchHideTimer = null; } };
    const hideControls = () => {
      clearHideTimer();
      rootEl.classList.remove('visible', 'topbar-hot');
      topBarEl.classList.remove('dragging');
    };
    const showControls = (autoHideMs) => {
      rootEl.classList.add('visible');
      clearHideTimer();
      if (autoHideMs > 0) touchHideTimer = setTimeout(hideControls, autoHideMs);
    };

    const renderState = (state) => {
      isPinned = Boolean(state?.pinned);
      isPassthrough = Boolean(state?.passthrough);
      pinBtn.classList.toggle('pinned', isPinned);
      pinBtn.setAttribute('aria-pressed', String(isPinned));
      setLabel(pinBtn, isPinned ? (T.unpin || 'Disable always on top') : (T.pin || 'Always on top'));
      passthroughBtn.classList.toggle('active', isPassthrough);
      passthroughBtn.setAttribute('aria-pressed', String(isPassthrough));
      setLabel(passthroughBtn, isPassthrough ? (T.unpassthrough || 'Disable click-through') : (T.passthrough || 'Enable click-through'));
      if (!isPassthrough) rootEl.classList.remove('topbar-hot');
      else if (!hotzoneActive) hideControls();
    };
    renderState({ pinned: false, passthrough: false });
    ov('get_overlay_state').then((s) => s && typeof s === 'object' && renderState(s)).catch(() => {});

    host.addEventListener('dambo-hotzone', (ev) => {
      hotzoneActive = Boolean(ev?.detail?.active);
      if (!isPassthrough) return;
      if (hotzoneActive) { showControls(0); rootEl.classList.toggle('topbar-hot', Boolean(ev?.detail?.inTopBar)); }
      else hideControls();
    });

    let touchDrag = null;
    const stopTouchDrag = (keepVisible) => {
      if (!touchDrag) return;
      const d = touchDrag;
      touchDrag = null;
      topBarEl.classList.remove('dragging');
      if (d.rafId !== null) cancelAnimationFrame(d.rafId);
      window.removeEventListener('pointermove', d.onMove);
      window.removeEventListener('pointerup', d.onEnd);
      window.removeEventListener('pointercancel', d.onEnd);
      topBarEl.removeEventListener('lostpointercapture', d.onEnd);
      try { if (topBarEl.hasPointerCapture?.(d.pointerId)) topBarEl.releasePointerCapture(d.pointerId); } catch (_) {}
      ov('set_interacting', { active: false, touch: true }).catch(() => {});
      if (keepVisible && !isPassthrough) showControls(4000);
    };

    const startTouchDrag = (e0) => {
      stopTouchDrag(false);
      showControls(0);
      topBarEl.classList.add('dragging');
      ov('set_interacting', { active: true, touch: true }).catch(() => {});
      const { pointerId, screenX: sx, screenY: sy } = e0;
      let dx = 0, dy = 0, sentX = 0, sentY = 0, dirty = false, inFlight = false;
      try { topBarEl.setPointerCapture(pointerId); } catch (_) {}

      const originP = Promise.all([winCmd('outerPosition', 'outer_position'), winCmd('scaleFactor', 'scale_factor')])
        .catch((err) => (console.error('[dambo overlay] failed to read window origin:', err), null));

      const pump = async () => {
        if (inFlight || !dirty) return;
        inFlight = true;
        try {
          const info = await originP;
          if (!info?.[0]) return;
          const scale = Number(info[1]) > 0 ? Number(info[1]) : (window.devicePixelRatio || 1);
          while (dirty) {
            dirty = false;
            if (dx === sentX && dy === sentY) continue;
            sentX = dx; sentY = dy;
            await setWinPos(info[0].x + dx * scale, info[0].y + dy * scale)
              .catch((err) => console.error('[dambo overlay] set_position failed:', err));
          }
        } finally {
          inFlight = false;
          if (dirty) pump();
        }
      };

      const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const ndx = ev.screenX - sx, ndy = ev.screenY - sy;
        if (ndx === dx && ndy === dy) return;
        dx = ndx; dy = ndy; dirty = true;
        if (touchDrag && touchDrag.rafId === null && !inFlight) {
          touchDrag.rafId = requestAnimationFrame(() => { if (touchDrag) touchDrag.rafId = null; pump(); });
        }
      };
      const onEnd = (ev) => {
        if (ev?.pointerId !== undefined && ev.pointerId !== pointerId) return;
        if (dirty) pump();
        stopTouchDrag(true);
      };

      touchDrag = { pointerId, onMove, onEnd, rafId: null };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
      topBarEl.addEventListener('lostpointercapture', onEnd);
    };

    const onMouseShow = (e) => { if (!isPassthrough && (!e.pointerType || e.pointerType === 'mouse')) showControls(0); };
    document.addEventListener('pointerenter', onMouseShow, true);
    document.addEventListener('pointermove', onMouseShow, true);
    document.addEventListener('pointerdown', (e) => {
      if (!isPassthrough && e.pointerType && e.pointerType !== 'mouse') showControls(touchDrag ? 0 : 4000);
    }, true);
    document.documentElement.addEventListener('pointerleave', (e) => {
      if (!isPassthrough && (!e.pointerType || e.pointerType === 'mouse')) hideControls();
    });
    document.documentElement.addEventListener('mouseleave', () => { if (!isPassthrough) hideControls(); });
    window.addEventListener('blur', () => { stopTouchDrag(false); topBarEl.classList.remove('dragging'); if (!isPassthrough) hideControls(); });
    topBarEl.addEventListener('pointerenter', () => { if (!isPassthrough || hotzoneActive) showControls(0); });

    shadow.querySelectorAll('.dambo-resize').forEach((el) => {
      const dir = el.getAttribute('data-resize');
      if (!dir) return;
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        withInteract(winCmd('startResizeDragging', 'start_resize_dragging', dir, { value: dir }));
      });
    });

    topBarEl.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.stopPropagation(); e.preventDefault();
      if (e.pointerType === 'mouse') {
        topBarEl.classList.add('dragging');
        const clear = () => topBarEl.classList.remove('dragging');
        window.addEventListener('pointerup', clear, { once: true });
        withInteract(winCmd('startDragging', 'start_dragging'), clear);
      } else {
        startTouchDrag(e);
      }
    });

    const toggleOverlay = (cmd, getNext, fallback, syncHotzone, e) => {
      const next = getNext();
      ov(cmd, { enabled: next })
        .then((s) => {
          const res = s && typeof s === 'object' ? s : fallback(next);
          if (syncHotzone || res.passthrough) hotzoneActive = Boolean(res.passthrough);
          renderState(res);
          if (res.passthrough) { showControls(0); rootEl.classList.add('topbar-hot'); }
          else showControls(e.pointerType && e.pointerType !== 'mouse' ? 4000 : 0);
        })
        .catch((err) => console.error(`[dambo overlay] ${cmd} failed:`, err));
    };

    const stop = (e) => e.stopPropagation();
    [
      [pinBtn, (e) => toggleOverlay('set_always_on_top', () => !isPinned, (n) => ({ pinned: n, passthrough: isPassthrough }), false, e)],
      [passthroughBtn, (e) => toggleOverlay('set_passthrough', () => !isPassthrough, () => ({ pinned: isPinned, passthrough: false }), true, e)],
      [settingsBtn, () => ov('open_manage').catch((err) => console.error('[dambo overlay] open_manage failed:', err))],
      [closeBtn, () => closeWin().catch((err) => console.error('[dambo overlay] close failed:', err))],
    ].forEach(([btn, onClick]) => {
      btn.addEventListener('pointerdown', stop);
      btn.addEventListener('mousedown', stop);
      btn.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); onClick(e); });
    });

    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeWin().catch(() => {}); }, true);
    (document.documentElement || document.body).appendChild(host);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
