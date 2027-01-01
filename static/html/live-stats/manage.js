import {
    FALLBACK_CONFIG, STORAGE_NS, archiveAndStartNewSession, createEmptySession, createTranslator,
    formatDateTime, formatMoney, loadRoomArchiveIndex, loadRoomSession, normalizeSession,
    resolveLocale, roomArchiveIndexKey, roomArchiveKey,
} from './shared.js';
import { copyToClipboard, delegateActions, mountSchemaManagePage, runWithAuthRetry } from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
let activeRoomId = 0, activeRoomState = null, cfg = { ...FALLBACK_CONFIG }, t = createTranslator(resolveLocale(cfg.locale));
let curSession = createEmptySession(), archiveIndex = [];
let metaEl, kpiGridEl, archiveCountEl, archiveListEl, archiveDetailEl;

const normalizeCfg = (raw) => {
    const c = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    return {
        hide_amounts: Boolean(c.hide_amounts), show_danmu_in_feed: Boolean(c.show_danmu_in_feed),
        auto_new_session_on_live: Boolean(c.auto_new_session_on_live),
        currency_mode: c.currency_mode === 'battery' ? 'battery' : 'cny',
        default_tab: ['all', 'sc', 'guard', 'gifts', 'interaction'].includes(c.default_tab) ? c.default_tab : 'all',
        max_items: Math.round(clamp(c.max_items, 50, 3000, 500)),
        vip_medal_min_level: Math.round(clamp(c.vip_medal_min_level, 1, 60, 10)),
        bg_style: c.bg_style === 'transparent' ? 'transparent' : 'glass',
        bg_opacity: clamp(c.bg_opacity, 0, 1, 0.3),
        locale: ['auto', 'zh-CN', 'en', 'ja'].includes(c.locale) ? c.locale : 'auto',
    };
};

const FIELDS = [
    { key: 'hide_amounts', group: '隐私、展示与统计口径设置', label: '隐藏具体金额数字（适配公开投屏谢榜）', type: 'bool' },
    { key: 'show_danmu_in_feed', group: '隐私、展示与统计口径设置', label: '在全部流水中显示并滚动普通弹幕', type: 'bool' },
    { key: 'auto_new_session_on_live', group: '隐私、展示与统计口径设置', label: '开播信号自动开启新场次', type: 'bool' },
    { key: 'currency_mode', group: '隐私、展示与统计口径设置', label: '收益显示单位', options: [{ value: 'cny', label: '人民币 (¥)' }, { value: 'battery', label: '电池 (电池)' }] },
    { key: 'default_tab', group: '隐私、展示与统计口径设置', label: '默认激活页签', options: [{ value: 'all', label: '全部流水' }, { value: 'sc', label: '醒目留言 (SC)' }, { value: 'guard', label: '大航海' }, { value: 'gifts', label: '礼物榜' }, { value: 'interaction', label: '弹幕与点赞互动' }] },
    { key: 'max_items', group: '隐私、展示与统计口径设置', label: '单场列表最大保留条数', type: 'number', widget: 'number', min: 50, max: 3000, step: 50 },
    { key: 'vip_medal_min_level', group: '隐私、展示与统计口径设置', label: '老粉回归本房灯牌等级阈值', type: 'number', widget: 'number', min: 1, max: 60, step: 1 },
    { key: 'bg_style', group: '隐私、展示与统计口径设置', label: '背景风格', options: [{ value: 'glass', label: '深色毛玻璃' }, { value: 'transparent', label: '透明融合' }] },
    { key: 'bg_opacity', group: '隐私、展示与统计口径设置', label: '背景不透明度', type: 'range', min: 0, max: 1, step: 0.05 },
    { key: 'locale', group: '隐私、展示与统计口径设置', label: '界面语言', options: [{ value: 'auto', label: '跟随浏览器 (Auto)' }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }] },
];

function renderKpi() {
    if (!kpiGridEl) return;
    const k = curSession.kpi;
    const room = activeRoomId > 0 ? (activeRoomState?.room_uname ? `${activeRoomState.room_uname} (${activeRoomId})` : `#${activeRoomId}`) : t('room_none');
    metaEl.textContent = `${room} · ${t('session_started')}: ${formatDateTime(curSession.started_at)}`;
    const cards = [
        [t('kpi_revenue'), formatMoney(k.revenue_seeds, cfg, t)], [t('kpi_sc'), `${k.sc_count} (${formatMoney(k.sc_seeds, cfg, t)})`],
        [t('kpi_guard'), `${k.guard_count}`], [t('kpi_like'), Number(k.like_count || 0).toLocaleString()],
        [t('kpi_danmu'), Number(k.danmu_count || 0).toLocaleString()], [t('kpi_social'), `${k.follow_count} / ${k.enter_count}`],
    ];
    kpiGridEl.replaceChildren(...cards.map(([label, val]) => el('div', 'kpi-box', el('span', null, label), el('strong', null, val))));
}

function renderArchives() {
    if (!archiveListEl) return;
    archiveCountEl.textContent = String(archiveIndex.length);
    if (!archiveIndex.length) { archiveListEl.replaceChildren(el('div', 'muted', t('archive_empty'))); return; }
    archiveListEl.replaceChildren(...archiveIndex.map((it) => {
        const k = it.kpi || {};
        return el('div', 'archive-row',
            el('div', null, el('div', null, el('strong', null, `${formatDateTime(it.started_at)} → ${formatDateTime(it.ended_at)}`)),
                el('div', 'muted', `${t('kpi_revenue')}: ${formatMoney(k.revenue_seeds, cfg, t)} · SC ${k.sc_count || 0} · 大航海 ${k.guard_count || 0} · 赞 ${k.like_count || 0} · 弹幕 ${k.danmu_count || 0}`)),
            el('div', 'row', el('button', { type: 'button', className: 'tb-btn tb-btn-sm', dataset: { action: 'view-archive', id: it.id } }, t('archive_view')),
                el('button', { type: 'button', className: 'tb-btn tb-btn-danger tb-btn-sm', dataset: { action: 'del-archive', id: it.id } }, t('archive_delete'))));
    }));
}

let loadSeq = 0;
async function loadSessionData() {
    const seq = ++loadSeq;
    const [cur, idx] = await Promise.all([loadRoomSession(activeRoomId, activeRoomState), loadRoomArchiveIndex(activeRoomId)]);
    if (seq !== loadSeq) return;
    curSession = cur; archiveIndex = Array.isArray(idx) ? idx : [];
    archiveDetailEl?.classList.add('hidden');
    renderKpi(); renderArchives();
}

async function inspectArchive(id, showToast) {
    const raw = await Dambo.storage.get(STORAGE_NS, roomArchiveKey(activeRoomId, id)).catch(() => null);
    if (!raw) return showToast('未找到该归档详情', 'danger');
    const sess = normalizeSession(raw), k = sess.kpi;
    archiveDetailEl.classList.remove('hidden');
    archiveDetailEl.replaceChildren(
        el('div', 'between', el('strong', null, `归档详情：${formatDateTime(sess.started_at)} → ${formatDateTime(sess.ended_at)}`),
            el('button', { type: 'button', className: 'tb-btn tb-btn-sm', onClick: () => archiveDetailEl.classList.add('hidden') }, t('archive_close'))),
        el('div', 'muted', `收益 ${formatMoney(k.revenue_seeds, cfg, t)} · SC ${k.sc_count} 条 · 大航海 ${k.guard_count} · 礼物 ${k.gift_count} · 点赞 ${k.like_count} · 弹幕 ${k.danmu_count} · 关注 ${k.follow_count} · 进房 ${k.enter_count}`),
        sess.sc_list.length
            ? el('div', 'detail-sc-list', ...sess.sc_list.map((sc) => el('div', 'detail-sc-item', el('strong', null, `${sc.uname} (${formatMoney(sc.price, cfg, t)})：`), sc.content || '(无留言)')))
            : el('div', 'muted', t('sc_empty')),
    );
}

mountSchemaManagePage({
    title: 'manage_title', fields: FIELDS, defaults: FALLBACK_CONFIG, normalize: normalizeCfg,
    translate: (k) => t(k),
    extraActions: [
        { id: 'btn-copy-nosafe', label: 'btn_copy_nosafe', cls: 'embed-hide', onClick: async ({ showToast }) => {
            const url = `${location.origin}/live-stats/?safe_top=0`;
            await copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
        } },
        { id: 'btn-new-session', label: 'btn_new_session', armedText: 'btn_confirm_new_session', cls: 'tb-btn-danger', onClick: async ({ showToast }) => {
            curSession = await archiveAndStartNewSession(curSession, activeRoomState || (activeRoomId > 0 ? { room_id: activeRoomId } : null));
            await loadSessionData(); showToast(t('toast_new_session'), 'ok');
        } },
    ],
    onSaved: (next) => {
        cfg = normalizeCfg(next); t = createTranslator(resolveLocale(cfg.locale));
        document.documentElement.lang = resolveLocale(cfg.locale); document.title = t('manage_title');
        renderKpi(); renderArchives();
    },
    extraMount: async (extraBox, { showToast, authModal, getDraft }) => {
        cfg = normalizeCfg(getDraft()); t = createTranslator(resolveLocale(cfg.locale));
        document.documentElement.lang = resolveLocale(cfg.locale); document.title = t('manage_title');
        metaEl = el('span', 'muted mono', '-'); kpiGridEl = el('div', 'kpi-grid');
        archiveCountEl = el('span', 'muted', '0'); archiveListEl = el('div', 'archive-list'); archiveDetailEl = el('div', 'archive-detail hidden');
        extraBox.parentElement.prepend(el('section', 'card stack', el('div', 'between', el('h2', 'card-title', '当前场次概览（全场景连续累计）'), metaEl), kpiGridEl));
        extraBox.appendChild(el('section', 'card stack', el('div', 'between', el('h2', 'card-title', t('archive_title')), archiveCountEl), archiveListEl, archiveDetailEl));

        delegateActions(extraBox, {
            'view-archive': (b) => inspectArchive(b.dataset.id, showToast),
            'del-archive': (b) => runWithAuthRetry(async () => {
                const id = b.dataset.id;
                await Dambo.storage.delete(STORAGE_NS, roomArchiveKey(activeRoomId, id)).catch(() => {});
                archiveIndex = archiveIndex.filter((x) => x && x.id !== id);
                await Dambo.storage.set(STORAGE_NS, roomArchiveIndexKey(activeRoomId), archiveIndex);
                archiveDetailEl.classList.add('hidden'); renderArchives(); showToast('已删除该历史归档', 'ok');
            }, authModal).catch((e) => showToast(e?.message || String(e), 'danger')),
        });

        const srv = await Dambo.system.status().then(s => s.room_state).catch(() => null);
        if (srv && Number(srv.room_id || 0) > 0) { activeRoomId = Number(srv.room_id); activeRoomState = srv; }
        await loadSessionData();
        Dambo.storage.watch(STORAGE_NS, () => loadSessionData());
        Dambo.connect({ channel: 'feed', replaySnapshot: false }).on('room_state', (rs) => {
            const nextId = Number(rs?.room_id || 0);
            if (nextId !== activeRoomId) { activeRoomId = nextId; activeRoomState = rs; loadSessionData(); }
            else if (rs) { activeRoomState = rs; renderKpi(); }
        });
    },
});
