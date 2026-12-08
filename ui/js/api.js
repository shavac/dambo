import { showToast, t, withLock } from './ui.js';

export const invoke = window.__TAURI__?.core?.invoke || window.__TAURI__?.invoke;
export const listen = window.__TAURI__?.event?.listen;

export async function safeInvoke(cmd, args, { lockKey = null, toastOk = '', errLabel = cmd, silent = false } = {}) {
    if (!invoke) return undefined;
    return withLock(lockKey, async () => {
        try {
            const res = args !== undefined ? await invoke(cmd, args) : await invoke(cmd);
            if (toastOk) showToast(toastOk);
            return res;
        } catch (err) {
            console.error(`${errLabel} failed:`, err);
            if (!silent) showToast(t('toast.error_prefix', { error: String(err) }));
            return undefined;
        }
    });
}

export async function toggleDesktopOverlay(pluginName, isOpen, displayName, sceneId = null) {
    const cmd = isOpen ? 'close_plugin_desktop' : 'open_plugin_desktop';
    const toastOk = t(isOpen ? 'toast.closed_desktop' : 'toast.opened_desktop', { name: displayName });
    const args = sceneId !== null && Number(sceneId) > 0 ? { pluginName, sceneId: Number(sceneId) } : { pluginName };
    const res = await safeInvoke(cmd, args, { toastOk, errLabel: 'toggle desktop overlay' });
    return res !== undefined;
}

export function bindBackendEvents(handlers) {
    if (!listen) return;
    for (const [eventName, handler] of Object.entries(handlers)) {
        listen(eventName, (event) => handler(event.payload, event));
    }
}

export function startPanelDragging() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cur && typeof cur.startDragging === 'function') {
        return cur.startDragging().catch(() =>
            window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_dragging')
        );
    }
    return window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_dragging');
}

export function startPanelEastResize() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cur && typeof cur.startResizeDragging === 'function') {
        return cur.startResizeDragging('East').catch(() =>
            window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_resize_dragging', { value: 'East' })
        );
    }
    return window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_resize_dragging', { value: 'East' });
}
