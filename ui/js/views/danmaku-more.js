import { canSendDanmaku, DANMAKU_COOLDOWN_MS, INPUT_BAR_LOGICAL_HEIGHT, state } from '../state.js';
import { $id, showToast, syncFields, t } from '../ui.js';
import { invoke, safeInvoke } from '../api.js';
import {
    closeAllMenus, ensureBaseLogicalHeight, hideAllDropdownMenusOnly, nextAnimationFrame,
    setDropdownOpen, setMoreMenuOpen, setPluginMenuOpen, stopPointerEastResize, stopPointerPanelMove,
    syncWindowHeight, waitForViewportHeightAtLeast,
} from '../panel-window.js';
import { syncRoomActionButton, updateRecordRawDisplay } from './room.js';
import { clearMiniGesture } from './mini-mode.js';

export const setLangSubmenuOpen = (open) => syncFields({
    'more-lang-submenu': { hidden: !open },
    'more-lang-trigger': { classes: { open: Boolean(open) }, attrs: { 'aria-expanded': String(Boolean(open)) } },
});

export function updateLanguageButtons(locale) {
    const norm = String(locale || state.locale || 'en').trim();
    let activeLabel = '';
    document.querySelectorAll('#more-lang-submenu .more-lang-option').forEach((btn) => {
        const active = (btn.getAttribute('data-locale') || '') === norm;
        btn.classList.toggle('active', active); btn.setAttribute('aria-checked', String(active));
        const chk = btn.querySelector('.menu-check'); if (chk) chk.textContent = active ? '✓' : '';
        if (active) activeLabel = btn.querySelector('.menu-item-label')?.textContent.trim() || norm;
    });
    if (activeLabel) syncFields({ 'more-lang-current': { text: activeLabel } });
}

export const syncDanmakuSendButton = () => syncFields({
    'danmaku-send-btn': {
        text: t(state.isSendingDanmaku ? 'danmaku.sending' : 'danmaku.send'),
        disabled: state.isSendingDanmaku || !canSendDanmaku() || !($id('danmaku-input')?.value || '').trim() || Date.now() < state.danmakuCooldownUntil,
    },
});
export const syncDanmakuUiState = () => (!canSendDanmaku() && state.isDanmakuBarOpen ? setDanmakuBarOpen(false) : (syncRoomActionButton(), syncDanmakuSendButton()));

export async function setDanmakuBarOpen(open) {
    const bar = $id('danmaku-bar'), input = $id('danmaku-input');
    if (!bar) return;
    const opSeq = ++state.danmakuBarOpSeq;
    const resetScroll = () => { document.documentElement.scrollTop = 0; if (document.body) document.body.scrollTop = 0; };
    const stale = () => opSeq !== state.danmakuBarOpSeq || !state.isDanmakuBarOpen || !canSendDanmaku();
    if (!open) {
        bar.classList.add('hidden'); input?.blur(); state.isDanmakuBarOpen = false;
        resetScroll(); syncDanmakuUiState(); await nextAnimationFrame();
        if (opSeq === state.danmakuBarOpSeq) await syncWindowHeight();
        return;
    }
    if (!canSendDanmaku()) return;
    hideAllDropdownMenusOnly(); state.isDanmakuBarOpen = true; syncDanmakuUiState();
    const baseH = await ensureBaseLogicalHeight();
    if (stale()) return;
    await syncWindowHeight();
    if (stale()) return;
    await waitForViewportHeightAtLeast(baseH + INPUT_BAR_LOGICAL_HEIGHT);
    if (stale()) return;
    bar.classList.remove('hidden'); await nextAnimationFrame();
    if (stale()) return void bar.classList.add('hidden');
    resetScroll(); input?.focus({ preventScroll: true }); resetScroll();
}

export async function submitDanmaku() {
    const input = $id('danmaku-input'), msg = input?.value.trim();
    if (!invoke || !input || state.isSendingDanmaku || Date.now() < state.danmakuCooldownUntil) return;
    if (!canSendDanmaku()) return syncDanmakuUiState();
    if (!msg) return;
    state.isSendingDanmaku = true; syncDanmakuSendButton();
    try {
        await invoke('send_danmaku', { msg });
        input.value = ''; state.danmakuCooldownUntil = Date.now() + DANMAKU_COOLDOWN_MS;
        clearTimeout(state.danmakuCooldownTimer);
        state.danmakuCooldownTimer = setTimeout(() => { state.danmakuCooldownTimer = null; syncDanmakuSendButton(); }, DANMAKU_COOLDOWN_MS);
    } catch (err) { console.error('Failed to send danmaku:', err); showToast(String(err)); }
    finally { state.isSendingDanmaku = false; syncDanmakuSendButton(); if (state.isDanmakuBarOpen) input.focus({ preventScroll: true }); }
}

export function bindDanmakuAndMoreEvents({ applyTranslations }) {
    const closeWin = () => invoke?.(state.auth?.is_login && state.room?.connected && state.room?.room_id > 0 && state.room?.is_live ? 'open_close_confirm' : 'close_window').catch(console.error);
    Object.entries({
        'min-btn': () => invoke?.('minimize_window').catch(console.error),
        'close-btn': closeWin,
        'more-btn': () => setMoreMenuOpen(Boolean($id('more-dropdown-menu')?.classList.contains('hidden'))),
        'more-open-config-btn': () => { setMoreMenuOpen(false); invoke?.('open_config_file').catch(console.error); },
        'more-open-rec-btn': () => { setMoreMenuOpen(false); invoke?.('open_folder', { kind: 'record' }).catch(console.error); },
        'more-open-log-btn': () => { setMoreMenuOpen(false); invoke?.('open_folder', { kind: 'log' }).catch(console.error); },
    }).forEach(([id, fn]) => $id(id)?.addEventListener('click', fn));

    $id('more-record-raw-btn')?.addEventListener('click', async () => {
        const next = await safeInvoke('set_record_raw', { enabled: !state.recordRawEnabled }, { errLabel: 'toggle record_raw' });
        if (next !== undefined) { updateRecordRawDisplay(next); showToast(t(next ? 'toast.record_raw_on' : 'toast.record_raw_off')); }
        setMoreMenuOpen(false);
    });
    const langGroup = $id('more-lang-submenu-group');
    langGroup?.addEventListener('mouseenter', () => setLangSubmenuOpen(true));
    langGroup?.addEventListener('mouseleave', () => setLangSubmenuOpen(false));
    document.querySelectorAll('#more-dropdown-menu > .more-menu-item').forEach((n) => n.addEventListener('mouseenter', () => setLangSubmenuOpen(false)));
    $id('more-lang-trigger')?.addEventListener('click', (e) => { e.stopPropagation(); setLangSubmenuOpen($id('more-lang-submenu')?.classList.contains('hidden') ?? true); });
    $id('more-lang-submenu')?.addEventListener('click', async (e) => {
        const btn = e.target instanceof Element ? e.target.closest('.more-lang-option') : null, locale = btn?.getAttribute('data-locale');
        if (!locale) return;
        e.stopPropagation();
        const payload = await safeInvoke('set_locale', { locale }, { errLabel: 'switch locale' });
        if (payload !== undefined) {
            payload ? applyTranslations(payload) : updateLanguageButtons(locale);
            showToast(t('toast.locale_updated', { locale: btn.querySelector('.menu-item-label')?.textContent.trim() || locale }));
        }
        setMoreMenuOpen(false);
    });
    const dmInput = $id('danmaku-input'), dmBtn = $id('danmaku-send-btn');
    dmInput?.addEventListener('input', syncDanmakuSendButton);
    dmInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submitDanmaku(); } });
    dmBtn?.addEventListener('pointerdown', (e) => e.preventDefault());
    dmBtn?.addEventListener('click', submitDanmaku);
    document.addEventListener('click', (e) => {
        if (e.target instanceof Node && !e.target.isConnected) return;
        [['room-dropdown-menu', '.room-selector-group', setDropdownOpen], ['more-dropdown-menu', '.more-menu-group', setMoreMenuOpen], ['plugin-dropdown-menu', '.plugin-menu-group', setPluginMenuOpen]]
            .forEach(([mId, sel, closer]) => { const m = $id(mId), g = document.querySelector(sel); if (m && !m.classList.contains('hidden') && g && !g.contains(e.target)) closer(false); });
    });
    document.addEventListener('pointerdown', (e) => {
        if (state.isDanmakuBarOpen && e.target instanceof Element && !e.target.closest('#danmaku-bar, #room-switch-btn, #drag-handle, #resize-handle-right') && e.target.closest('button, input, textarea, select, a, .room-pill, .menu-item, .plugin-row')) setDanmakuBarOpen(false);
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeAllMenus(); if (state.isDanmakuBarOpen) setDanmakuBarOpen(false); } });
    window.addEventListener('blur', () => {
        clearMiniGesture(); stopPointerEastResize(); stopPointerPanelMove();
        if (Date.now() >= Number(state.suppressBlurCloseUntil || 0)) closeAllMenus();
        const r = $id('room-input'); if (r && document.activeElement === r) r.blur();
    });
}
