import { applyActivePluginsState, state } from '../state.js';
import { $id, applySceneColor, syncFields, t } from '../ui.js';
import { invoke } from '../api.js';
import { scheduleSyncPanelMinWidth, setPluginMenuOpen } from '../panel-window.js';
import { fetchPendingAclCount, renderPlugins } from './plugins.js';

export function updateTopbarTrigger() {
    const pendingPart = state.pendingAclCount > 0 ? ` · ${t('hub.acl_pending_banner', { count: state.pendingAclCount })}` : '';
    syncFields({
        'plugin-trigger-label': { text: t('hub.trigger_label') },
        'plugin-dropdown-btn': { title: `${t('plugin.trigger_title')}${pendingPart}` },
    });
    const activeScene = state.scenes.find((s) => Number(s.id) === Number(state.activeSceneId));
    applySceneColor($id('plugin-dropdown-btn'), activeScene?.color);
}

export function renderScenes(payload) {
    if (payload && typeof payload === 'object') {
        if (typeof payload.active_scene === 'number') state.activeSceneId = payload.active_scene;
        if (Array.isArray(payload.scenes)) state.scenes = payload.scenes.filter((s) => s && Number(s.id) > 0 && s.visible !== false);
        if (Array.isArray(payload.desktop_open_scene_ids)) {
            state.desktopOpenSceneIds = payload.desktop_open_scene_ids.map(Number).filter((id) => Number.isFinite(id) && id > 0);
        }
        if (payload.active_plugins && typeof payload.active_plugins === 'object') applyActivePluginsState(payload.active_plugins);
    }
    updateTopbarTrigger();
    scheduleSyncPanelMinWidth();
}

export function bindSceneHubEvents() {
    $id('plugin-dropdown-btn')?.addEventListener('click', async () => {
        const willOpen = Boolean($id('plugin-dropdown-menu')?.classList.contains('hidden'));
        setPluginMenuOpen(willOpen);
        if (!willOpen || !invoke) return;
        try {
            const [scenesPayload, plugins] = await Promise.all([invoke('get_scenes'), invoke('get_plugins'), fetchPendingAclCount()]);
            if (scenesPayload) renderScenes(scenesPayload);
            if (Array.isArray(plugins)) renderPlugins(plugins);
        } catch (err) { console.error('Failed to refresh scenes/plugins:', err); }
    });
}
