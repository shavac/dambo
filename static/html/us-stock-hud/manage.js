import {
    createToast,
    copyToClipboard,
    findSceneByRef,
    sceneUrlKey,
    createAuthModalController,
    delegateActions,
} from '/sdk/shared/manage-kit.js';

const Engine = window.UsStockEngine;
const { el, clamp } = Dambo.utils;
const $ = (id) => document.getElementById(id);

const urlParams = new URLSearchParams(window.location.search || '');
const isEmbedded = urlParams.get('embed') === '1' || (() => {
    try { return window.self !== window.top; } catch (_) { return true; }
})();
if (isEmbedded) document.body.classList.add('is-embedded');

const CFG_FIELDS = [
    ['market_data_mode', 'cfg-market-mode', 'str'],
    ['market_session_override', 'cfg-session-override', 'str'],
    ['poll_interval_sec', 'cfg-poll-sec', 'int', 3, 120, 10],
    ['enable_finnhub_ws', 'cfg-enable-ws', 'bool'],
    ['allow_trading_when_closed', 'cfg-trade-closed', 'bool'],
    ['marquee_major_tickers', 'cfg-marquee-major', 'trim', 200],
    ['watchlist_tickers', 'cfg-watchlist', 'trim', 200],
    ['require_fan_medal', 'cfg-require-medal', 'bool'],
    ['guard_bypass_medal', 'cfg-guard-bypass', 'bool'],
    ['room_medal_name', 'cfg-room-medal', 'trim', 40],
    ['min_medal_level', 'cfg-min-medal-lv', 'int', 1, 40, 1],
    ['focus_auto_rotate_sec', 'cfg-rot-sec', 'int', 3, 120, 10],
    ['focus_lock_lv0_sec', 'cfg-lock-lv0', 'int', 3, 60, 8],
    ['focus_lock_lv1_sec', 'cfg-lock-lv1', 'int', 4, 60, 12],
    ['focus_lock_lv2_sec', 'cfg-lock-lv2', 'int', 5, 120, 20],
    ['focus_lock_lv3_sec', 'cfg-lock-lv3', 'int', 5, 120, 25],
    ['pos_card_duration_sec', 'cfg-pos-dur', 'int', 3, 20, 6],
    ['initial_balance', 'cfg-init-bal', 'int', 1000, 100000000, 100000],
    ['min_trade_usd', 'cfg-min-trade', 'int', 1, 100000, 100],
    ['short_leverage', 'cfg-short-lev', 'num', 1, 10, 2],
    ['liquidation_maint_ratio', 'cfg-liq-ratio', 'num', 0.05, 0.8, 0.2],
    ['commission_bps', 'cfg-comm-bps', 'int', 0, 100, 0],
    ['trade_cooldown_ms', 'cfg-cooldown', 'int', 0, 15000, 1500],
    ['whale_threshold_usd', 'cfg-whale-usd', 'int', 1000, 10000000, 25000],
    ['banner_duration_sec', 'cfg-banner-sec', 'int', 2, 15, 5],
    ['allow_fractional_shares', 'cfg-frac-shares', 'bool'],
    ['hud_title', 'cfg-hud-title', 'trim', 48, Engine.DEFAULT_CONFIG.hud_title],
    ['bg_mode', 'cfg-bg-mode', 'str'],
    ['bg_opacity', 'cfg-bg-opacity', 'num', 0, 1, 0.95],
    ['color_up', 'cfg-color-up', 'color', '#00E676'],
    ['color_down', 'cfg-color-down', 'color', '#FF3B30'],
    ['color_gold', 'cfg-color-gold', 'color', '#F59E0B'],
    ['leaderboard_top_n', 'cfg-lb-topn', 'int', 5, 8, 6],
    ['leaderboard_sort', 'cfg-lb-sort', 'str'],
    ['holding_rotate_sec', 'cfg-hold-rot', 'num', 1.5, 15, 3.5],
    ['marquee_speed_sec', 'cfg-mq-speed', 'int', 12, 90, 38],
];

const PRESETS = {
    'open-acct': { uid: 9000, uname: '新手股民', medal: '小鲸鱼', lv: 5, guard: '0', content: '开户' },
    'bal-query': { uid: 9004, uname: '氪金总督', medal: '小鲸鱼', lv: 30, guard: '1', content: '资产' },
    'no-medal': { uid: 9001, uname: '路人甲(无牌)', medal: '', lv: 0, guard: '0', content: '买入 NVDA 5000' },
    'lv0-quote': { uid: 9002, uname: '普通粉丝', medal: '小鲸鱼', lv: 8, guard: '0', content: '查股 AAPL' },
    'lv2-preempt': { uid: 9003, uname: '华尔街提督', medal: '小鲸鱼', lv: 22, guard: '2', content: '查股 TSLA' },
    'lv3-whale': { uid: 9004, uname: '氪金总督', medal: '小鲸鱼', lv: 30, guard: '1', content: '买入 NVDA all' },
    'short-tsla': { uid: 9005, uname: '空军司令', medal: '小鲸鱼', lv: 15, guard: '3', content: '做空 TSLA 25000' },
    'cover-tsla': { uid: 9005, uname: '空军司令', medal: '小鲸鱼', lv: 15, guard: '3', content: '平空 TSLA' },
    'pos-card': { uid: 9004, uname: '氪金总督', medal: '小鲸鱼', lv: 30, guard: '1', content: '持仓' },
};

const panels = {
    config: $('panel-config'),
    sim: $('panel-sim'),
    accounts: $('panel-accounts'),
    telemetry: $('panel-telemetry'),
};
const tabBtns = Array.from(document.querySelectorAll('[data-tab]'));
const sceneSelectEl = $('scene-select');
const cfgFinnhubKeyEl = $('cfg-finnhub-key');

let currentMeta = null;
let currentCfg = Object.assign({}, Engine.DEFAULT_CONFIG);
const accountsMap = new Map();
const quotesMap = new Map();
const guardOverridesMap = new Map();
let runtimeTelemetry = null;
let runtimeFocus = null;
let recentFeed = [];
let resetSeasonArmed = false;
let resetSeasonTimer = null;
let cfgWatchBound = false;

const toastRaw = createToast($('toast'));
const showToast = (msg, isErr) => toastRaw(msg, isErr ? 'danger' : 'ok', 3200);

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('auth-submit-btn'),
    cancelBtn: $('auth-cancel-btn'),
    errorEl: $('auth-error-text'),
    onUnlock: async (token) => {
        await Dambo.plugin.unlockManage(token);
        showToast('管理员口令验证成功');
        loadAll();
    },
});

function handleApiError(err, fallback) {
    if (err && err.code === 'UNAUTHORIZED') { authModal.open(''); return; }
    showToast((err && err.message) || fallback || '操作失败', true);
}

const makeBadge = (text, cls) => el('span', cls ? `badge ${cls}` : 'badge', text);

function resolveObsUrl(meta, extraQuery) {
    const rel = meta && meta.route
        ? meta.route
        : (Dambo.scene && typeof Dambo.scene.appendToUrl === 'function'
            ? Dambo.scene.appendToUrl('/' + Dambo.plugin.name + '/')
            : '/' + Dambo.plugin.name + '/');
    const url = new URL(rel, window.location.origin);
    if (extraQuery) Object.entries(extraQuery).forEach(([k, v]) => url.searchParams.set(k, v));
    return url.toString();
}

function sceneDisplayLabel(s) {
    if (!s) return '暂无直播场景';
    const slug = String(s.slug || '').trim();
    return slug ? `${s.name} (${slug})` : `${s.name} (#${s.id})`;
}

async function copyText(str, label) {
    try {
        await copyToClipboard(str);
        showToast(`已复制${label}：${str}`);
    } catch (_) {
        showToast(`请手动复制：${str}`);
    }
}

async function loadSceneSelector() {
    if (!sceneSelectEl || !Dambo.scene || typeof Dambo.scene.list !== 'function') return;
    const badge = $('scene-context-badge');
    const curRef = (Dambo.scene.key && String(Dambo.scene.key).trim()) ||
        (Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
    try {
        const payload = await Dambo.scene.list();
        const list = ((payload && Array.isArray(payload.scenes)) ? payload.scenes : []).filter((s) => s && Number(s.id) > 0);
        if (!list.length) {
            sceneSelectEl.disabled = true;
            sceneSelectEl.replaceChildren(el('option', { value: '' }, '暂无直播场景'));
            if (badge) badge.textContent = '暂无直播场景';
            return;
        }
        sceneSelectEl.disabled = false;
        const activeId = Number((payload && payload.active_scene) || 0);
        const matched = findSceneByRef(list, curRef)
            || (activeId > 0 && list.find((s) => Number(s.id) === activeId))
            || list[0];
        const targetKey = String(matched.url_key || '').trim() || sceneUrlKey(matched);
        if (targetKey && targetKey.toLowerCase() !== curRef.toLowerCase()) {
            try {
                const nextUrl = new URL(window.location.href);
                nextUrl.searchParams.set('scene', targetKey);
                window.history.replaceState(null, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
            } catch (_) {}
        }
        sceneSelectEl.replaceChildren(...list.map((s) => el('option', {
            value: String(s.url_key || '').trim() || sceneUrlKey(s),
            selected: Number(s.id) === Number(matched.id),
        }, sceneDisplayLabel(s))));
        if (badge) badge.textContent = sceneDisplayLabel(matched);
    } catch (_) {
        if (badge) badge.textContent = curRef ? `Scene ${curRef}` : '未选场景';
    }
}

function populateConfigForm(cfg) {
    currentCfg = Object.assign({}, Engine.DEFAULT_CONFIG, cfg || {});
    cfgFinnhubKeyEl.value = String(currentCfg.finnhub_api_key || '');
    CFG_FIELDS.forEach(([key, id]) => {
        const node = $(id);
        if (!node) return;
        if (node.type === 'checkbox') node.checked = Boolean(currentCfg[key]);
        else node.value = currentCfg[key] !== undefined && currentCfg[key] !== null ? String(currentCfg[key]) : '';
    });
    const hasKey = Boolean(String(currentCfg.finnhub_api_key || '').trim());
    const effDemo = currentCfg.market_data_mode === 'demo' || (currentCfg.market_data_mode === 'auto' && !hasKey);
    const tabMode = $('tab-mode-badge');
    tabMode.textContent = effDemo ? '本地演练' : 'Finnhub 实盘';
    tabMode.className = effDemo ? 'badge warn' : 'badge ok';
    renderMetaBadges();
}

function collectConfigFromForm() {
    const out = { finnhub_api_key: cfgFinnhubKeyEl.value.trim() };
    CFG_FIELDS.forEach(([key, id, type, a, b, c]) => {
        const node = $(id);
        if (!node) return;
        if (type === 'bool') out[key] = Boolean(node.checked);
        else if (type === 'int') out[key] = Math.round(clamp(node.value, a, b, c));
        else if (type === 'num') out[key] = clamp(node.value, a, b, c);
        else if (type === 'trim') out[key] = (node.value.trim() || c || '').slice(0, a);
        else if (type === 'color') out[key] = node.value || a;
        else out[key] = node.value;
    });
    return out;
}

function renderMetaBadges() {
    if (!currentMeta) return;
    const title = currentMeta.name || currentMeta.plugin_name;
    $('plugin-title').textContent = title;
    document.title = `${title} · 控制面板`;
    if (currentMeta.description) $('plugin-desc').textContent = currentMeta.description;
    $('obs-url-code').textContent = resolveObsUrl(currentMeta);
    const hasKey = Boolean(String(currentCfg.finnhub_api_key || '').trim());
    $('plugin-badges').replaceChildren(
        makeBadge(`v${currentMeta.version}`, 'accent'),
        makeBadge('16:9 HUD', 'accent'),
        makeBadge(hasKey ? 'Finnhub Key 已配置' : '当前无 Key (自动演练)', hasKey ? 'ok' : 'warn'),
    );
}

function renderAccounts() {
    const ranked = Engine.computeLeaderboard(accountsMap, quotesMap, currentCfg);
    $('tab-accounts-count').textContent = String(ranked.length);
    $('accounts-summary-line').textContent = `共 ${ranked.length} 位已开户交易员（资产实时重算）`;
    const listEl = $('accounts-list');

    if (!ranked.length) {
        listEl.replaceChildren(el('div', 'item-card muted', '暂无玩家账户，可通过上方“弹幕演练器”或直播间弹幕开户下单。'));
        return;
    }

    listEl.replaceChildren(...ranked.map((row) => {
        const gm = Engine.priorityToGuardMeta(row.guardPriority);
        const holdDesc = row.holdings.length
            ? row.holdings.map((h) => `${h.side === 'short' ? '[空]' : '[多]'}${h.ticker}×${Engine.formatShares(h.shares)} (${Engine.formatPct(h.pnlPct)})`).join(' · ')
            : '空仓';
        return el('div', 'item-card',
            el('div', 'item-main',
                el('div', 'row',
                    el('strong', '', `#${row.rank} ${row.name}`),
                    gm.priority > 0 && makeBadge(`${gm.icon} ${gm.label}`, 'warn'),
                    row.uid > 0 && makeBadge(`UID ${row.uid}`, ''),
                    row.liquidationCount > 0 && makeBadge(`爆仓 ${row.liquidationCount} 次`, 'err'),
                ),
                el('div', 'muted', `总资产 ${Engine.formatUsd(row.totalEquity)} · 收益 ${Engine.formatPct(row.pnlPct)} · 现金 ${Engine.formatUsd(row.cash)} · ${holdDesc}`),
            ),
            el('div', 'row',
                el('button', {
                    type: 'button',
                    class: 'small danger',
                    dataset: { action: 'del-account', key: row.key, name: row.name },
                }, '删除账户'),
            ),
        );
    }));
}

function renderTelemetry() {
    const hudBadge = $('runtime-hud-badge');
    const telLine = $('telemetry-line');
    if (runtimeTelemetry) {
        const t = runtimeTelemetry;
        hudBadge.textContent = t.mode === 'demo'
            ? '展示端在线 · 演练模式'
            : `展示端在线 · ${t.apiState}${t.wsState === 'open' ? ' + WS' : ''}`;
        hudBadge.className = t.apiState === 'invalid_key' || t.apiState === 'rate_limited' ? 'badge warn' : 'badge ok';
        telLine.textContent = `模式: ${t.mode} | WS: ${t.wsState} (${t.wsSubscribedCount || 0} 标的) | 近1分钟 REST: ${t.requestsLastMin || 0}/${t.maxReqPerMin || 54}`;
    } else {
        hudBadge.textContent = '等待连接展示端';
        hudBadge.className = 'badge warn';
        telLine.textContent = '尚未收到展示端上报数据（请确认已在直播姬 / OBS / 浏览器打开 /us-stock-hud/）';
    }

    if (runtimeFocus) {
        const lock = runtimeFocus.activeLock;
        const lockDesc = lock ? `当前锁定: ${lock.symbol} (${lock.ownerName} Lv${lock.priority})` : `当前自动轮换: ${runtimeFocus.currentFocus}`;
        const qDesc = (runtimeFocus.queueLength || 0) > 0
            ? ` · 排队中 (${runtimeFocus.queueLength}): ${(runtimeFocus.queue || []).map((q) => `${q.symbol}(${q.ownerName}:Lv${q.priority})`).join(', ')}`
            : ' · 队列空闲';
        $('focus-queue-box').textContent = lockDesc + qDesc;
    }

    const feedEl = $('manage-feed-list');
    feedEl.replaceChildren(...(recentFeed.length
        ? recentFeed.slice(0, 12).map((ev) => el('div', 'item-card',
            el('span', '', `[${ev.type || 'trade'}] ${ev.name || '观众'}：${ev.summary || ''}`),
            el('span', 'muted', ev.snapshotText || new Date(ev.ts || Date.now()).toLocaleTimeString()),
        ))
        : [el('div', 'item-card muted', '暂无成交或查股记录')]));

    const syms = Array.from(quotesMap.keys()).sort();
    $('tab-quotes-count').textContent = String(syms.length);
    const gridEl = $('manage-quotes-grid');
    gridEl.replaceChildren(...(syms.length
        ? syms.map((sym) => {
            const q = quotesMap.get(sym);
            return el('div', 'q-tile',
                el('div', 'between', el('strong', '', sym), makeBadge(Engine.formatPct(q.dp), Number(q.dp) >= 0 ? 'ok' : 'err')),
                el('div', 'q-price', Engine.formatPrice(q.c)),
                el('div', 'muted', String(q.source || 'cache')),
            );
        })
        : [el('div', 'item-card muted', '暂无行情缓存')]));
}

async function sendControlCommand(payload) {
    try {
        await Dambo.memory.set('control', 'command', Object.assign({}, payload, { nonce: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}` }));
        return true;
    } catch (err) {
        handleApiError(err, '发送控制指令失败');
        return false;
    }
}

async function sendSimDanmaku(item, toastMsg) {
    if (await sendControlCommand({ action: 'sim_danmaku', item: Object.assign({ kind: 'chat', timestamp: Date.now() }, item) })) {
        showToast(toastMsg);
    }
}

async function runSymbolControl(action, extra, okMsg) {
    const sym = Engine.normalizeTicker($('ctrl-symbol').value);
    if (!sym) { showToast('请输入合法美股代码', true); return; }
    if (await sendControlCommand(Object.assign({ action, symbol: sym }, extra))) {
        showToast(okMsg(sym));
    }
}

delegateActions($('manage-root'), {
    'switch-tab': (btn) => {
        const name = btn.dataset.tab;
        Object.entries(panels).forEach(([k, p]) => p.classList.toggle('hidden', k !== name));
        tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    },
    'copy-obs': () => copyText(resolveObsUrl(currentMeta), '挂件链接'),
    'copy-obs-transparent': () => copyText(resolveObsUrl(currentMeta, { bg_mode: 'transparent' }), '纯透明挂件链接'),
    'copy-contract': async () => {
        try {
            const payload = await Dambo.plugin.contract();
            const md = payload && payload.contract_markdown ? String(payload.contract_markdown) : '';
            if (!md) { showToast('契约内容为空', true); return; }
            await copyText(md, 'AI 联动契约');
        } catch (err) { handleApiError(err, '复制 AI 联动契约失败'); }
    },
    'reload-all': () => loadAll(),
    'open-scenes': () => window.open('/admin/scene/', '_blank', 'noopener'),
    'toggle-key': (btn) => {
        const isPass = cfgFinnhubKeyEl.type === 'password';
        cfgFinnhubKeyEl.type = isPass ? 'text' : 'password';
        btn.textContent = isPass ? '隐藏' : '显示';
    },
    'save-key': async () => {
        try {
            await Dambo.config.set('finnhub_api_key', cfgFinnhubKeyEl.value.trim());
            showToast('Finnhub API Key 已保存并热同步');
        } catch (err) { handleApiError(err, '保存 Key 失败'); }
    },
    'test-key': async () => {
        const resEl = $('key-test-result');
        const key = cfgFinnhubKeyEl.value.trim();
        if (!key) { resEl.textContent = '请先输入 Finnhub API Key'; return; }
        resEl.textContent = '正在请求 Finnhub AAPL 实时报价…';
        try {
            const res = await fetch('https://finnhub.io/api/v1/quote?symbol=AAPL&token=' + encodeURIComponent(key));
            if (res.status === 401 || res.status === 403) { resEl.textContent = `认证失败 (HTTP ${res.status})：请核对 API Key`; return; }
            if (res.status === 429) { resEl.textContent = '触发限流 (HTTP 429)，请 30 秒后重试'; return; }
            const data = await res.json();
            resEl.textContent = data && Number(data.c) > 0
                ? `连通成功！AAPL 当前价 ${Engine.formatPrice(data.c)} (${Engine.formatPct(data.dp)})`
                : '请求成功但未返回有效价格';
        } catch (err) {
            resEl.textContent = '网络请求失败：' + ((err && err.message) || '请检查网络');
        }
    },
    'save-all-cfg': async () => {
        try {
            const payload = collectConfigFromForm();
            await Dambo.config.set(payload);
            populateConfigForm(payload);
            showToast('全部参数已保存并热更新至 HUD');
        } catch (err) { handleApiError(err, '保存配置失败'); }
    },
    'reset-all-cfg': async () => {
        try {
            await Dambo.config.reset();
            populateConfigForm(await Dambo.config.get());
            showToast('已恢复全部默认参数');
        } catch (err) { handleApiError(err, '恢复默认失败'); }
    },
    'sim-preset': async (btn) => {
        const p = PRESETS[btn.dataset.preset];
        if (!p) return;
        $('sim-uid').value = String(p.uid);
        $('sim-uname').value = p.uname;
        $('sim-medal-name').value = p.medal;
        $('sim-medal-lv').value = String(p.lv);
        $('sim-guard-level').value = p.guard;
        $('sim-content').value = p.content;
        await sendSimDanmaku({
            uid: p.uid, uname: p.uname, medal_name: p.medal || undefined,
            medal_level: p.lv || undefined, guard_level: Number(p.guard) > 0 ? Number(p.guard) : undefined, content: p.content,
        }, `已发送演练弹幕：${p.uname} -> ${p.content}`);
    },
    'ctrl-pin': () => runSymbolControl('pin_focus', {}, (s) => `已切换主图焦点至 ${s}`),
    'ctrl-pump': () => runSymbolControl('price_shock', { pct: 48 }, (s) => `已触发 ${s} 暴涨 +48% 演练`),
    'ctrl-dump': () => runSymbolControl('price_shock', { pct: -25 }, (s) => `已触发 ${s} 暴跌 -25% 演练`),
    'ctrl-clear-feed': async () => {
        if (await sendControlCommand({ action: 'clear_feed' })) {
            recentFeed = [];
            renderTelemetry();
            showToast('已清空成交流水展示');
        }
    },
    'del-account': async (btn) => {
        try {
            await Dambo.storage.delete('accounts', btn.dataset.key);
            accountsMap.delete(btn.dataset.key);
            renderAccounts();
            showToast(`已删除账户 ${btn.dataset.name}`);
        } catch (err) { handleApiError(err, '删除账户失败'); }
    },
    'reset-season': async (btn) => {
        if (!resetSeasonArmed) {
            resetSeasonArmed = true;
            btn.textContent = '再次点击确认清空全部账户！';
            clearTimeout(resetSeasonTimer);
            resetSeasonTimer = setTimeout(() => {
                resetSeasonArmed = false;
                btn.textContent = '重置新赛季 (清空全员账本)';
            }, 4000);
            return;
        }
        resetSeasonArmed = false;
        clearTimeout(resetSeasonTimer);
        btn.textContent = '重置新赛季 (清空全员账本)';
        try {
            await Dambo.storage.clearNamespace('accounts');
            await Dambo.storage.clearNamespace('state').catch(() => {});
            accountsMap.clear();
            renderAccounts();
            showToast('新赛季已开启，全部玩家账本已清空');
        } catch (err) { handleApiError(err, '重置赛季失败'); }
    },
});

if (sceneSelectEl) {
    sceneSelectEl.addEventListener('change', () => {
        const nextRef = String(sceneSelectEl.value || '').trim();
        if (!nextRef) return;
        const target = new URL(window.location.href);
        target.searchParams.set('scene', nextRef);
        window.location.assign(target.toString());
    });
}

$('sim-danmaku-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const content = $('sim-content').value.trim();
    if (!content) return;
    const medal = $('sim-medal-name').value.trim();
    const guard = Number($('sim-guard-level').value || 0);
    await sendSimDanmaku({
        uid: Math.max(0, Math.floor(Number($('sim-uid').value || 0))),
        uname: $('sim-uname').value.trim() || '测试玩家',
        medal_name: medal || undefined,
        medal_level: medal ? Math.max(0, Math.floor(Number($('sim-medal-lv').value || 0))) : undefined,
        guard_level: guard > 0 ? guard : undefined,
        content,
    }, `已推送测试弹幕：${content}`);
});

$('adjust-cash-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('adj-name').value.trim();
    if (!name) return;
    const player = { uid: Math.max(0, Math.floor(Number($('adj-uid').value || 0))), uname: name };
    const key = Engine.accountKeyForPlayer(player);
    const val = Number($('adj-val').value || 0);
    const guardOv = $('adj-guard').value;
    const existing = accountsMap.get(key);
    const acct = existing ? Object.assign(JSON.parse(JSON.stringify(existing)), { name }) : Engine.createInitialAccount(player, 0, currentCfg, Date.now());
    acct.cash = Engine.roundMoney(Math.max(0, $('adj-op').value === 'set' ? val : Number(acct.cash || 0) + val));
    acct.updated_at = Date.now();
    try {
        if (guardOv !== '') {
            const pri = Number(guardOv);
            acct.guard_priority = pri;
            if (pri === 0) {
                await Dambo.storage.delete('guard_overrides', key);
                guardOverridesMap.delete(key);
            } else {
                await Dambo.storage.set('guard_overrides', key, pri);
                guardOverridesMap.set(key, pri);
            }
        }
        await Dambo.storage.set('accounts', key, acct);
        accountsMap.set(key, acct);
        renderAccounts();
        showToast(`已更新玩家 ${name} 账户`);
    } catch (err) { handleApiError(err, '更新账户失败'); }
});

function replaceMapFromObj(map, obj, transform) {
    map.clear();
    Object.entries(obj || {}).forEach(([k, v]) => map.set(k, transform ? transform(v) : v));
}

async function loadAll() {
    try {
        await loadSceneSelector();
        if (!cfgWatchBound) {
            cfgWatchBound = true;
            Dambo.config.watch(() => Dambo.config.get().then(populateConfigForm).catch(() => {}));
        }
        const [meta, cfg, accts, guards, quotes, rt] = await Promise.all([
            Dambo.plugin.meta({ force: true }),
            Dambo.config.get(),
            Dambo.storage.list('accounts').catch(() => ({})),
            Dambo.storage.list('guard_overrides').catch(() => ({})),
            Dambo.memory.list('quotes').catch(() => ({})),
            Dambo.memory.list('runtime').catch(() => ({})),
        ]);
        currentMeta = meta;
        populateConfigForm(cfg);
        replaceMapFromObj(accountsMap, accts);
        replaceMapFromObj(guardOverridesMap, guards, Number);
        replaceMapFromObj(quotesMap, quotes);
        runtimeTelemetry = (rt && rt.telemetry) || null;
        runtimeFocus = (rt && rt.focus) || null;
        if (rt && Array.isArray(rt.recent_feed)) recentFeed = rt.recent_feed;
        renderMetaBadges();
        renderAccounts();
        renderTelemetry();
    } catch (err) {
        handleApiError(err, '加载控制台数据失败');
    }
}

Dambo.storage.watch('accounts', (ev) => {
    if (!ev) return;
    if (ev.op === 'clear') accountsMap.clear();
    else if (ev.op === 'delete' && Array.isArray(ev.keys)) ev.keys.forEach((k) => accountsMap.delete(k));
    else if (ev.values) Object.entries(ev.values).forEach(([k, v]) => accountsMap.set(k, v));
    else {
        Dambo.storage.list('accounts').then((all) => { replaceMapFromObj(accountsMap, all); renderAccounts(); }).catch(() => {});
        return;
    }
    renderAccounts();
});

Dambo.memory.watch('quotes', (ev) => {
    if (!ev || !ev.values) return;
    Object.entries(ev.values).forEach(([k, v]) => quotesMap.set(k, v));
    renderAccounts();
    renderTelemetry();
});

Dambo.memory.watch('runtime', (ev) => {
    if (!ev || !ev.values) return;
    if (ev.values.telemetry) runtimeTelemetry = ev.values.telemetry;
    if (ev.values.focus) runtimeFocus = ev.values.focus;
    if (Array.isArray(ev.values.recent_feed)) recentFeed = ev.values.recent_feed;
    renderTelemetry();
});

Dambo.topics.subscribe('@self', 'trade_feed', (msg) => {
    if (!msg || !msg.payload) return;
    recentFeed.unshift(msg.payload);
    if (recentFeed.length > 30) recentFeed.length = 30;
    renderTelemetry();
});

loadAll();
