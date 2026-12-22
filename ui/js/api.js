import { showToast, t, withLock } from './ui.js';

export const invoke = window.__TAURI__?.core?.invoke;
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

export async function toggleDesktopOverlay(pluginName, role, preset, isOpen, displayName) {
    const cmd = isOpen ? 'close_plugin_desktop' : 'open_plugin_desktop';
    const toastOk = t(isOpen ? 'toast.closed_desktop' : 'toast.opened_desktop', { name: displayName });
    const args = { pluginName, role, ...(preset && preset !== 'default' ? { preset } : {}) };
    return (await safeInvoke(cmd, args, { toastOk, errLabel: 'toggle desktop overlay' })) !== undefined;
}

export function bindBackendEvents(handlers) {
    if (!listen) return;
    for (const [eventName, handler] of Object.entries(handlers)) {
        listen(eventName, (event) => handler(event.payload, event));
    }
}

const currentWin = () => window.__TAURI__?.window?.getCurrentWindow?.();

export const startPanelDragging = () => currentWin()?.startDragging?.();
export const startPanelEastResize = () => currentWin()?.startResizeDragging?.('East');
