import { canSendDanmaku, DANMAKU_COOLDOWN_MS, INPUT_BAR_LOGICAL_HEIGHT, state } from '../state.js';
import { $id, showToast, syncFields, t } from '../ui.js';
import { invoke, safeInvoke } from '../api.js';
import {
    closeAllMenus,
    ensureBaseLogicalHeight,
    hideAllDropdownMenusOnly,
    nextAnimationFrame,
    setDropdownOpen,
    setMoreMenuOpen,
    setPluginMenuOpen,
    stopPointerEastResize,
    stopPointerPanelMove,
    syncWindowHeight,
    waitForViewportHeightAtLeast,
} from '../panel-window.js';
import { syncRoomActionButton, updateRecordRawDisplay } from './room.js';
import { clearMiniGesture } from './mini-mode.js';

export function setLangSubmenuOpen(open) {
    const isOpen = Boolean(open);
    syncFields({
        'more-lang-submenu': { hidden: !isOpen },
        'more-lang-trigger': { classes: { open: isOpen }, attrs: { 'aria-expanded': String(isOpen) } },
    });
}

export function updateLanguageButtons(locale) {
    const normalized = String(locale || state.locale || 'en').trim();
    let activeLabel = '';
    document.querySelectorAll('#more-lang-submenu .more-lang-option').forEach((btn) => {
        const active = (btn.getAttribute('data-locale') || '') === normalized;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
        const checkEl = btn.querySelector('.menu-check');
        if (checkEl) checkEl.textContent = active ? '✓' : '';
        if (active) activeLabel = btn.querySelector('.menu-item-label')?.textContent.trim() || normalized;
    });
    if (activeLabel) syncFields({ 'more-lang-current': { text: activeLabel } });
}

export function syncDanmakuSendButton() {
    const input = $id('danmaku-input');
    const inCooldown = Date.now() < state.danmakuCooldownUntil;
    const hasText = Boolean((input?.value || '').trim());
    syncFields({
        'danmaku-send-btn': {
            text: t(state.isSendingDanmaku ? 'danmaku.sending' : 'danmaku.send'),
            disabled: state.isSendingDanmaku || !canSendDanmaku() || !hasText || inCooldown,
        },
    });
}

export function syncDanmakuUiState() {
    if (!canSendDanmaku() && state.isDanmakuBarOpen) {
        setDanmakuBarOpen(false);
        return;
    }
    syncRoomActionButton();
    syncDanmakuSendButton();
}

export async function setDanmakuBarOpen(open) {
    const bar = $id('danmaku-bar');
    const input = $id('danmaku-input');
    if (!bar) return;

    const opSeq = ++state.danmakuBarOpSeq;
    const resetScroll = () => {
        document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
    };

    if (open) {
        if (!canSendDanmaku()) return;
        hideAllDropdownMenusOnly();
        state.isDanmakuBarOpen = true;
        syncDanmakuUiState();

        const baseH = await ensureBaseLogicalHeight();
        if (opSeq !== state.danmakuBarOpSeq || !state.isDanmakuBarOpen || !canSendDanmaku()) return;

        await syncWindowHeight();
        if (opSeq !== state.danmakuBarOpSeq || !state.isDanmakuBarOpen || !canSendDanmaku()) return;

        await waitForViewportHeightAtLeast(baseH + INPUT_BAR_LOGICAL_HEIGHT);
        if (opSeq !== state.danmakuBarOpSeq || !state.isDanmakuBarOpen || !canSendDanmaku()) return;

        bar.classList.remove('hidden');
        await nextAnimationFrame();
        if (opSeq !== state.danmakuBarOpSeq || !state.isDanmakuBarOpen || !canSendDanmaku()) {
            bar.classList.add('hidden');
            return;
        }

        resetScroll();
        input?.focus({ preventScroll: true });
        resetScroll();
    } else {
        bar.classList.add('hidden');
        input?.blur();
        state.isDanmakuBarOpen = false;
        resetScroll();
        syncDanmakuUiState();

        await nextAnimationFrame();
        if (opSeq !== state.danmakuBarOpSeq) return;
        await syncWindowHeight();
    }
}

export async function submitDanmaku() {
    const input = $id('danmaku-input');
    if (!invoke || !input || state.isSendingDanmaku) return;
    if (!canSendDanmaku()) {
        syncDanmakuUiState();
        return;
    }
    if (Date.now() < state.danmakuCooldownUntil) return;

    const msg = input.value.trim();
    if (!msg) return;

    state.isSendingDanmaku = true;
    syncDanmakuSendButton();
    try {
        await invoke('send_danmaku', { msg });
        input.value = '';
        state.danmakuCooldownUntil = Date.now() + DANMAKU_COOLDOWN_MS;
        if (state.danmakuCooldownTimer !== null) clearTimeout(state.danmakuCooldownTimer);
        state.danmakuCooldownTimer = setTimeout(() => {
            state.danmakuCooldownTimer = null;
            syncDanmakuSendButton();
        }, DANMAKU_COOLDOWN_MS);
    } catch (err) {
        console.error('Failed to send danmaku:', err);
        showToast(String(err));
    } finally {
        state.isSendingDanmaku = false;
        syncDanmakuSendButton();
        if (state.isDanmakuBarOpen) input.focus({ preventScroll: true });
    }
}

export function bindDanmakuAndMoreEvents({ applyTranslations }) {
    let closeConfirmTimer = null;
    const clearCloseConfirm = () => {
        if (closeConfirmTimer !== null) {
            clearTimeout(closeConfirmTimer);
            closeConfirmTimer = null;
        }
        $id('close-btn')?.classList.remove('confirm-close');
    };

    const winActions = {
        'min-btn': () => invoke && invoke('minimize_window').catch(console.error),
        'close-btn': () => {
            if (!invoke) return;
            const shouldConfirm = Boolean(
                state.auth?.is_login && state.room?.connected && state.room?.room_id > 0 && state.room?.is_live
            );
            if (shouldConfirm && closeConfirmTimer === null) {
                $id('close-btn')?.classList.add('confirm-close');
                showToast(t('confirm.close_while_live'), 3800);
                closeConfirmTimer = setTimeout(clearCloseConfirm, 4000);
                return;
            }
            clearCloseConfirm();
            invoke('close_window').catch(console.error);
        },
        'more-btn': () => {
            const menu = $id('more-dropdown-menu');
            setMoreMenuOpen(menu ? menu.classList.contains('hidden') : false);
        },
        'more-open-config-btn': () => {
            setMoreMenuOpen(false);
            if (invoke) invoke('open_config_file').catch(console.error);
        },
        'more-open-rec-btn': () => {
            setMoreMenuOpen(false);
            if (invoke) invoke('open_folder', { kind: 'record' }).catch(console.error);
        },
        'more-open-log-btn': () => {
            setMoreMenuOpen(false);
            if (invoke) invoke('open_folder', { kind: 'log' }).catch(console.error);
        },
    };
    for (const [id, fn] of Object.entries(winActions)) {
        $id(id)?.addEventListener('click', fn);
    }

    $id('more-record-raw-btn')?.addEventListener('click', async () => {
        const nextState = await safeInvoke('set_record_raw', { enabled: !state.recordRawEnabled }, {
            errLabel: 'toggle record_raw',
        });
        if (nextState !== undefined) {
            updateRecordRawDisplay(nextState);
            showToast(t(nextState ? 'toast.record_raw_on' : 'toast.record_raw_off'));
        }
        setMoreMenuOpen(false);
    });

    const langSubmenuGroup = $id('more-lang-submenu-group');
    langSubmenuGroup?.addEventListener('mouseenter', () => setLangSubmenuOpen(true));
    langSubmenuGroup?.addEventListener('mouseleave', () => setLangSubmenuOpen(false));
    document.querySelectorAll('#more-dropdown-menu > .more-menu-item').forEach((item) => {
        item.addEventListener('mouseenter', () => setLangSubmenuOpen(false));
    });
    $id('more-lang-trigger')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const submenu = $id('more-lang-submenu');
        setLangSubmenuOpen(submenu ? submenu.classList.contains('hidden') : true);
    });

    $id('more-lang-submenu')?.addEventListener('click', async (e) => {
        const btn = e.target instanceof Element ? e.target.closest('.more-lang-option') : null;
        if (!btn) return;
        e.stopPropagation();
        const locale = btn.getAttribute('data-locale');
        if (!locale) return;
        const payload = await safeInvoke('set_locale', { locale }, { errLabel: 'switch locale' });
        if (payload !== undefined) {
            if (payload) applyTranslations(payload);
            else updateLanguageButtons(locale);
            const label = btn.querySelector('.menu-item-label')?.textContent.trim() || locale;
            showToast(t('toast.locale_updated', { locale: label }));
        }
        setMoreMenuOpen(false);
    });

    const danmakuInputEl = $id('danmaku-input');
    danmakuInputEl?.addEventListener('input', syncDanmakuSendButton);
    danmakuInputEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            submitDanmaku();
        }
    });

    const danmakuSendBtnEl = $id('danmaku-send-btn');
    danmakuSendBtnEl?.addEventListener('pointerdown', (e) => e.preventDefault());
    danmakuSendBtnEl?.addEventListener('click', () => submitDanmaku());

    document.addEventListener('click', (e) => {
        if (e.target instanceof Element && !e.target.closest('#close-btn')) {
            clearCloseConfirm();
        }
        if (e.target instanceof Node && !e.target.isConnected) return;

        const closeIfOutside = (menuId, groupSel, closer) => {
            const menu = $id(menuId);
            const group = document.querySelector(groupSel);
            if (menu && !menu.classList.contains('hidden') && group && !group.contains(e.target)) {
                closer(false);
            }
        };
        closeIfOutside('room-dropdown-menu', '.room-selector-group', setDropdownOpen);
        closeIfOutside('more-dropdown-menu', '.more-menu-group', setMoreMenuOpen);
        closeIfOutside('plugin-dropdown-menu', '.plugin-menu-group', setPluginMenuOpen);
    });

    document.addEventListener(
        'pointerdown',
        (e) => {
            if (!state.isDanmakuBarOpen) return;
            const target = e.target instanceof Element ? e.target : null;
            if (!target) return;
            if (target.closest('#danmaku-bar, #room-switch-btn, #drag-handle, #resize-handle-right')) return;
            if (target.closest('button, input, textarea, select, a, .room-pill, .menu-item, .plugin-row')) {
                setDanmakuBarOpen(false);
            }
        },
        true
    );

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeAllMenus();
            if (state.isDanmakuBarOpen) setDanmakuBarOpen(false);
        }
    });

    window.addEventListener('blur', () => {
        clearMiniGesture();
        stopPointerEastResize();
        stopPointerPanelMove();
        closeAllMenus();
        const roomInputEl = $id('room-input');
        if (roomInputEl && document.activeElement === roomInputEl) roomInputEl.blur();
    });
}
