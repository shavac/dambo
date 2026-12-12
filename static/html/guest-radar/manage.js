import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    createBlankRoomState,
    normalizeConfig,
    parseEnabledWindows,
    resolveLocale,
    roomStateKey,
    tr,
} from './shared.js';

const { el } = Dambo.utils;
const $ = (id) => document.getElementById(id);

let scenes = [];
let editingSceneRef = '';
let currentRoomId = 0;
let config = normalizeConfig({});
let locale = resolveLocale('auto');
let toastTimer = null;

function t(key, vars) {
    return tr(locale, key, vars);
}

function showToast(msg) {
    const node = $('toast');
    if (!node) return;
    node.textContent = String(msg || '');
    node.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.add('hidden'), 2200);
}

function formatSceneLabel(s) {
    if (!s) return '-';
    const pk = String(s.preset_key || '').trim().toLowerCase();
    const name = ['chat', 'game', 'sing', 'watch', 'dashboard'].includes(pk) ? t(`scene_preset_${pk}`) : (s.name || `#${s.id}`);
    const slug = String(s.slug || '').trim();
    if (slug && slug.toLowerCase() !== name.toLowerCase()) return `${name} (${slug})`;
    return name;
}

function applyLocaleTexts() {
    locale = resolveLocale(config.locale === 'auto' ? '' : config.locale);
    document.documentElement.lang = locale;
    document.title = t('manage_title');
    const textMap = {
        'ui-manage-title': 'manage_title',
        'btn-copy-url': 'btn_copy_url',
        'btn-clear-room': 'btn_clear_room',
        'btn-save-cfg': 'btn_save',
        'btn-reset-cfg': 'btn_reset',
        'sec-rules': 'sec_rules',
        'sec-rules-desc': 'sec_rules_desc',
        'rule-guard': 'rule_guard',
        'rule-guard-desc': 'rule_guard_desc',
        'rule-admin': 'rule_admin',
        'rule-admin-desc': 'rule_admin_desc',
        'rule-high-medal': 'rule_high_medal',
        'rule-high-medal-desc': 'rule_high_medal_desc',
        'rule-returning': 'rule_returning',
        'rule-returning-desc': 'rule_returning_desc',
        'rule-relation-tail': 'rule_relation_tail',
        'rule-relation-tail-desc': 'rule_relation_tail_desc',
        'rule-high-value': 'rule_high_value',
        'rule-high-value-desc': 'rule_high_value_desc',
        'lbl-threshold-lv': 'lbl_threshold_lv',
        'lbl-threshold-score': 'lbl_threshold_score',
        'sec-alert': 'sec_alert',
        'sec-chart': 'sec_chart',
        'sec-appearance': 'sec_appearance',
        'lbl-alert-duration': 'lbl_alert_duration',
        'lbl-max-pinned': 'lbl_max_pinned',
        'lbl-dismiss-on-chat': 'lbl_dismiss_on_chat',
        'lbl-reduce-motion': 'lbl_reduce_motion',
        'lbl-cooldown': 'lbl_cooldown',
        'lbl-max-history': 'lbl_max_history',
        'lbl-show-chart': 'lbl_show_chart',
        'lbl-default-win': 'lbl_default_win',
        'lbl-enabled-wins': 'lbl_enabled_wins',
        'lbl-custom-mins': 'lbl_custom_mins',
        'lbl-cycle-secs': 'lbl_cycle_secs',
        'lbl-bg-opacity': 'lbl_bg_opacity',
        'lbl-locale': 'lbl_locale',
        'opt-win-5m': 'opt_win_5m',
        'opt-win-10m': 'opt_win_10m',
        'opt-win-1h': 'opt_win_1h',
        'opt-win-session': 'opt_win_session',
        'opt-win-custom': 'opt_win_custom',
        'opt-loc-auto': 'opt_loc_auto',
        'chk-win-session': 'win_session',
        'chk-win-custom': 'opt_win_custom',
    };
    for (const [id, key] of Object.entries(textMap)) {
        const node = $(id);
        if (node) node.textContent = t(key);
    }
    renderSceneSelect();
}

function renderSceneSelect() {
    const sel = $('scene-select');
    if (!sel) return;
    const opts = [el('option', { value: '', selected: editingSceneRef === '' }, 'Default')];
    for (const s of scenes) {
        const key = String(s.url_key || s.slug || s.id);
        opts.push(el('option', { value: key, selected: editingSceneRef === key }, formatSceneLabel(s)));
    }
    sel.replaceChildren(...opts);
}

function syncRuleCardStates() {
    const pairs = [
        ['cfg-pin-guard', 'rule-card-guard', null],
        ['cfg-pin-admin', 'rule-card-admin', null],
        ['cfg-pin-high-medal', 'rule-card-medal', 'cfg-medal-min'],
        ['cfg-pin-returning', 'rule-card-returning', null],
        ['cfg-pin-relation-tail', 'rule-card-tail', null],
        ['cfg-pin-high-value', 'rule-card-newcomer', 'cfg-contrib-min'],
    ];
    for (const [chkId, cardId, inputId] of pairs) {
        const on = Boolean($(chkId)?.checked);
        $(cardId)?.classList.toggle('is-off', !on);
        if (inputId && $(inputId)) {
            $(inputId).disabled = !on;
        }
    }
    const showChart = Boolean($('cfg-show-chart')?.checked);
    $('chart-options-body')?.classList.toggle('is-collapsed', !showChart);
}

function writeFormFromConfig(cfg) {
    $('cfg-pin-guard').checked = cfg.pin_guard !== false;
    $('cfg-pin-admin').checked = cfg.pin_admin !== false;
    $('cfg-pin-high-medal').checked = cfg.pin_high_medal !== false;
    $('cfg-pin-returning').checked = cfg.pin_returning !== false;
    $('cfg-pin-relation-tail').checked = cfg.pin_relation_tail !== false;
    $('cfg-pin-high-value').checked = cfg.pin_high_value !== false;

    $('cfg-alert-duration').value = String(cfg.alert_duration_secs);
    $('cfg-max-pinned').value = String(cfg.max_pinned_alerts);
    $('cfg-dismiss-on-chat').checked = Boolean(cfg.dismiss_on_chat);
    $('cfg-reduce-motion').checked = Boolean(cfg.reduce_motion);
    $('cfg-medal-min').value = String(cfg.medal_level_min);
    $('cfg-contrib-min').value = String(cfg.contribution_threshold);
    $('cfg-cooldown').value = String(cfg.cooldown_secs);
    $('cfg-max-history').value = String(cfg.max_history);
    $('cfg-show-chart').checked = Boolean(cfg.show_chart);
    $('cfg-default-win').value = cfg.default_chart_window;
    $('cfg-custom-mins').value = String(cfg.custom_chart_minutes);
    $('cfg-cycle-secs').value = String(cfg.chart_cycle_secs);
    $('cfg-bg-opacity').value = String(cfg.bg_opacity);
    $('val-bg-opacity').textContent = `${Math.round(cfg.bg_opacity * 100)}%`;
    $('cfg-locale').value = cfg.locale;

    const enabled = new Set(parseEnabledWindows(cfg.enabled_chart_windows));
    document.querySelectorAll('.cfg-win-chk').forEach((chk) => {
        chk.checked = enabled.has(chk.value);
    });
    syncRuleCardStates();
}

function readConfigFromForm() {
    const checkedWins = [...document.querySelectorAll('.cfg-win-chk')]
        .filter((chk) => chk.checked)
        .map((chk) => chk.value);
    return normalizeConfig({
        pin_guard: $('cfg-pin-guard').checked,
        pin_admin: $('cfg-pin-admin').checked,
        pin_high_medal: $('cfg-pin-high-medal').checked,
        pin_returning: $('cfg-pin-returning').checked,
        pin_relation_tail: $('cfg-pin-relation-tail').checked,
        pin_high_value: $('cfg-pin-high-value').checked,
        alert_duration_secs: Number($('cfg-alert-duration').value),
        max_pinned_alerts: Number($('cfg-max-pinned').value),
        dismiss_on_chat: $('cfg-dismiss-on-chat').checked,
        reduce_motion: $('cfg-reduce-motion').checked,
        medal_level_min: Number($('cfg-medal-min').value),
        contribution_threshold: Number($('cfg-contrib-min').value),
        cooldown_secs: Number($('cfg-cooldown').value),
        max_history: Number($('cfg-max-history').value),
        show_chart: $('cfg-show-chart').checked,
        default_chart_window: $('cfg-default-win').value,
        enabled_chart_windows: checkedWins.join(','),
        custom_chart_minutes: Number($('cfg-custom-mins').value),
        chart_cycle_secs: Number($('cfg-cycle-secs').value),
        bg_opacity: Number($('cfg-bg-opacity').value),
        locale: $('cfg-locale').value,
    });
}

async function loadSceneConfig() {
    try {
        const raw = editingSceneRef ? await Dambo.config.getForScene(editingSceneRef) : await Dambo.config.get();
        config = normalizeConfig(raw);
    } catch (err) {
        console.warn('[guest-radar/m] load config failed:', err);
        config = normalizeConfig({});
    }
    writeFormFromConfig(config);
    applyLocaleTexts();
}

async function saveConfig() {
    const next = readConfigFromForm();
    try {
        if (editingSceneRef) {
            await Dambo.config.setForScene(editingSceneRef, next);
        } else {
            await Dambo.config.set(next);
        }
        config = next;
        writeFormFromConfig(config);
        applyLocaleTexts();
        showToast(t('toast_saved'));
        if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'dambo:config-saved', plugin: 'guest-radar', scene: editingSceneRef }, '*');
        }
    } catch (err) {
        showToast(String(err?.message || err));
    }
}

async function resetConfig() {
    try {
        if (editingSceneRef) {
            await Dambo.config.setForScene(editingSceneRef, FALLBACK_CONFIG);
        } else {
            await Dambo.config.reset();
        }
        config = normalizeConfig(FALLBACK_CONFIG);
        writeFormFromConfig(config);
        applyLocaleTexts();
        showToast(t('toast_reset'));
    } catch (err) {
        showToast(String(err?.message || err));
    }
}

async function clearCurrentRoom() {
    if (currentRoomId <= 0) return;
    try {
        await Dambo.storage.set(STORAGE_NS, roomStateKey(currentRoomId), createBlankRoomState(currentRoomId));
        showToast(t('toast_cleared'));
    } catch (err) {
        showToast(String(err?.message || err));
    }
}

function bindEvents() {
    $('scene-select').addEventListener('change', (e) => {
        editingSceneRef = String(e.target.value || '');
        loadSceneConfig();
    });
    $('cfg-bg-opacity').addEventListener('input', (e) => {
        $('val-bg-opacity').textContent = `${Math.round(Number(e.target.value) * 100)}%`;
    });
    for (const id of [
        'cfg-pin-guard',
        'cfg-pin-admin',
        'cfg-pin-high-medal',
        'cfg-pin-returning',
        'cfg-pin-relation-tail',
        'cfg-pin-high-value',
        'cfg-show-chart',
    ]) {
        $(id)?.addEventListener('change', syncRuleCardStates);
    }
    $('btn-save-cfg').addEventListener('click', saveConfig);
    $('btn-reset-cfg').addEventListener('click', resetConfig);
    $('btn-clear-room').addEventListener('click', clearCurrentRoom);
    $('btn-copy-url').addEventListener('click', async () => {
        const base = `${window.location.origin}/guest-radar/`;
        const url = editingSceneRef ? `${base}?scene=${encodeURIComponent(editingSceneRef)}` : base;
        try {
            await navigator.clipboard.writeText(url);
            showToast(t('toast_copied'));
        } catch (_) {
            showToast(url);
        }
    });
}

async function init() {
    bindEvents();
    const qs = new URLSearchParams(window.location.search || '');
    editingSceneRef = String(qs.get('scene') || '').trim();

    try {
        const scResp = await Dambo.scene.list();
        scenes = (Array.isArray(scResp?.scenes) ? scResp.scenes : []).filter((s) => s && Number(s.id) > 0);
    } catch (_) {
        scenes = [];
    }

    const srv = Dambo?.system?.currentSession ? await Dambo.system.currentSession().catch(() => null) : null;
    currentRoomId = Math.floor(Number(srv?.room_id || 0));
    $('room-meta-label').textContent = currentRoomId > 0 ? `Room #${currentRoomId}` : t('room_none');

    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
    client.on('snapshot', (snap) => {
        currentRoomId = Math.floor(Number(snap?.room_id || 0));
        $('room-meta-label').textContent = currentRoomId > 0 ? `Room #${currentRoomId}` : t('room_none');
    });
    client.on('room_state', (rs) => {
        currentRoomId = Math.floor(Number(rs?.room_id || 0));
        $('room-meta-label').textContent = currentRoomId > 0 ? `Room #${currentRoomId}` : t('room_none');
    });

    window.addEventListener('dambo-locale-changed', () => {
        if (config.locale === 'auto') applyLocaleTexts();
    });

    await loadSceneConfig();
}

init();
