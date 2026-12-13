import {
    copyToClipboard, createArmedConfirmButton, createAuthModalController, createToast,
    delegateActions, findSceneByRef, renderSchemaFields, sceneUrlKey,
} from '/sdk/shared/manage-kit.js';

const Engine = window.UsStockEngine, { el, clamp } = Dambo.utils, $ = (id) => document.getElementById(id);
try { if (new URLSearchParams(window.location.search).get('embed') === '1' || window.self !== window.top) document.body.classList.add('is-embedded'); } catch (_) { document.body.classList.add('is-embedded'); }

const G1 = '一、行情源与美股开闭市', G2 = '二、粉丝牌准入与大航海焦点抢占', G3 = '三、模拟撮合引擎与做空风控', G4 = '四、终端视觉与透明叠加';
const num = (group, key, label, min, max, step, int = true) => ({ group, key, label, type: 'number', widget: 'number', min, max, step, int });
const bool = (group, key, label) => ({ group, key, label, type: 'bool' });
const sel = (group, key, label, opts) => ({ group, key, label, type: 'string', options: opts.map(([value, labelText]) => ({ value, label: labelText })) });
const str = (group, key, label, maxLen, placeholder = '') => ({ group, key, label, type: 'string', maxLen, placeholder });
const clr = (group, key, label) => ({ group, key, label, type: 'color' });

const SCHEMA_FIELDS = [
    sel(G1, 'market_data_mode', '行情模式', [['auto', '自动切换 (有Key实盘 / 无Key演练)'], ['finnhub', '仅 Finnhub 实盘行情'], ['demo', '仅本地模拟演练行情']]),
    sel(G1, 'market_session_override', '美股时段显示', [['auto', '自动实时美东时间 (ET)'], ['regular', '已开市·盘中 Regular'], ['pre', '盘前 Pre-Market'], ['after', '盘后 After-Hours'], ['closed', '已闭市 Closed']]),
    num(G1, 'poll_interval_sec', 'REST 轮询间隔(秒)', 3, 120, 1), bool(G1, 'enable_finnhub_ws', '启用 Finnhub WebSocket 逐笔推流'), bool(G1, 'allow_trading_when_closed', '闭市/盘前盘后允许模拟下单'),
    str(G1, 'marquee_major_tickers', '顶部大盘与巨头跑马灯', 200), str(G1, 'watchlist_tickers', '默认补位自选股 (不足8支时补位)', 200),
    bool(G2, 'require_fan_medal', '开启粉丝牌(灯牌)硬性准入'), bool(G2, 'guard_bypass_medal', '大航海成员免灯牌准入'),
    str(G2, 'room_medal_name', '限定本房粉丝牌名称', 40, '留空接受任意有效灯牌'), num(G2, 'min_medal_level', '最低粉丝牌等级', 1, 40, 1),
    num(G2, 'focus_auto_rotate_sec', '自选自动轮换间隔(秒)', 3, 120, 1), num(G2, 'focus_lock_lv0_sec', '普通灯牌锁定时长(秒)', 3, 60, 1),
    num(G2, 'focus_lock_lv1_sec', '舰长 Lv1 锁定时长(秒)', 4, 60, 1), num(G2, 'focus_lock_lv2_sec', '提督 Lv2 锁定时长(秒)', 5, 120, 1),
    num(G2, 'focus_lock_lv3_sec', '总督 Lv3 锁定时长(秒)', 5, 120, 1), num(G2, 'pos_card_duration_sec', '持仓悬浮卡停留(秒)', 3, 20, 1),
    num(G3, 'initial_balance', '开户初始虚拟美元 (USD)', 1000, 100000000, 1000), num(G3, 'min_trade_usd', '最小下单金额 (USD)', 1, 100000, 50),
    num(G3, 'short_leverage', '做空杠杆倍数', 1, 10, 0.5, false), num(G3, 'liquidation_maint_ratio', '爆仓维持保证金率', 0.05, 0.8, 0.05, false),
    num(G3, 'commission_bps', '手续费率 (bps)', 0, 100, 1), num(G3, 'trade_cooldown_ms', '单玩家冷却 (ms)', 0, 15000, 100),
    num(G3, 'whale_threshold_usd', 'Whale Alert 门槛 (USD)', 1000, 10000000, 1000), num(G3, 'banner_duration_sec', '战报横幅停留(秒)', 2, 15, 1), bool(G3, 'allow_fractional_shares', '允许碎股成交'),
    str(G4, 'hud_title', '终端标题标识', 48), sel(G4, 'bg_mode', '背景渲染风格', [['solid', '深炭灰/午夜蓝金融终端'], ['glass', '半透明毛玻璃叠加'], ['transparent', '纯透明背景 (直播叠加)']]),
    num(G4, 'bg_opacity', '背景不透明度', 0, 1, 0.05, false), clr(G4, 'color_up', '上涨/做多颜色'), clr(G4, 'color_down', '下跌/做空颜色'), clr(G4, 'color_gold', '榜首/巨鲸颜色'),
    num(G4, 'leaderboard_top_n', '排行榜人数', 5, 8, 1), sel(G4, 'leaderboard_sort', '排行榜排序', [['equity', '按实时总资产排序'], ['return_pct', '按总收益率排序']]),
    num(G4, 'holding_rotate_sec', '重仓标签轮播(秒)', 1.5, 15, 0.5, false), num(G4, 'marquee_speed_sec', '跑马灯滚动周期(秒)', 12, 90, 2),
];
const PRESETS = {
    'open-acct': [9000, '新手股民', '小鲸鱼', 5, '0', '开户'], 'bal-query': [9004, '氪金总督', '小鲸鱼', 30, '1', '资产'],
    'no-medal': [9001, '路人甲(无牌)', '', 0, '0', '买入 NVDA 5000'], 'lv0-quote': [9002, '普通粉丝', '小鲸鱼', 8, '0', '查股 AAPL'],
    'lv2-preempt': [9003, '华尔街提督', '小鲸鱼', 22, '2', '查股 TSLA'], 'lv3-whale': [9004, '氪金总督', '小鲸鱼', 30, '1', '买入 NVDA all'],
    'short-tsla': [9005, '空军司令', '小鲸鱼', 15, '3', '做空 TSLA 25000'], 'cover-tsla': [9005, '空军司令', '小鲸鱼', 15, '3', '平空 TSLA'], 'pos-card': [9004, '氪金总督', '小鲸鱼', 30, '1', '持仓'],
};

let currentMeta = null, currentCfg = { ...Engine.DEFAULT_CONFIG }, runtimeTelemetry = null, runtimeFocus = null, recentFeed = [], cfgWatchBound = false;
const accountsMap = new Map(), quotesMap = new Map(), guardOverridesMap = new Map();
const toastRaw = createToast($('toast')), showToast = (msg, isErr) => toastRaw(msg, isErr ? 'danger' : 'ok', 3200);
const makeBadge = (text, cls = '') => el('span', cls ? `badge ${cls}` : 'badge', text);
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('auth-submit-btn'), cancelBtn: $('auth-cancel-btn'), errorEl: $('auth-error-text'),
    onUnlock: async (tok) => { await Dambo.plugin.unlockManage(tok); showToast('管理员口令验证成功'); loadAll(); },
});
const handleApiError = (err, fb) => (err?.code === 'UNAUTHORIZED' ? authModal.open('') : showToast(err?.message || fb || '操作失败', true));
const schemaForm = renderSchemaFields($('cfg-schema-mount'), SCHEMA_FIELDS, { ...currentCfg });
const resolveObsUrl = (meta, extra) => { const u = new URL(meta?.route || (Dambo.scene?.appendToUrl ? Dambo.scene.appendToUrl(`/${Dambo.plugin.name}/`) : `/${Dambo.plugin.name}/`), window.location.origin); if (extra) Object.entries(extra).forEach(([k, v]) => u.searchParams.set(k, v)); return u.toString(); };
const sceneLabel = (s) => (!s ? '暂无直播场景' : (String(s.slug || '').trim() ? `${s.name} (${s.slug.trim()})` : `${s.name} (#${s.id})`));
const copyText = (str, label) => copyToClipboard(str).then(() => showToast(`已复制${label}：${str}`)).catch(() => showToast(`请手动复制：${str}`));

async function loadSceneSelector() {
    const selEl = $('scene-select'), sb = $('scene-context-badge'); if (!selEl || !Dambo.scene?.list) return;
    const curRef = String(Dambo.scene.key || '').trim() || (Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
    try {
        const payload = await Dambo.scene.list(), list = (Array.isArray(payload?.scenes) ? payload.scenes : []).filter((s) => s && Number(s.id) > 0);
        if (!list.length) { selEl.disabled = true; selEl.replaceChildren(el('option', { value: '' }, '暂无直播场景')); if (sb) sb.textContent = '暂无直播场景'; return; }
        selEl.disabled = false;
        const activeId = Number(payload?.active_scene || 0), matched = findSceneByRef(list, curRef) || (activeId > 0 && list.find((s) => Number(s.id) === activeId)) || list[0];
        const key = String(matched.url_key || '').trim() || sceneUrlKey(matched);
        if (key && key.toLowerCase() !== curRef.toLowerCase()) { try { const u = new URL(window.location.href); u.searchParams.set('scene', key); window.history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (_) {} }
        selEl.replaceChildren(...list.map((s) => el('option', { value: String(s.url_key || '').trim() || sceneUrlKey(s), selected: Number(s.id) === Number(matched.id) }, sceneLabel(s))));
        if (sb) sb.textContent = sceneLabel(matched);
    } catch (_) { if (sb) sb.textContent = curRef ? `Scene ${curRef}` : '未选场景'; }
}
function populateConfigForm(cfg) {
    currentCfg = { ...Engine.DEFAULT_CONFIG, ...(cfg || {}) }; $('cfg-finnhub-key').value = String(currentCfg.finnhub_api_key || ''); schemaForm.sync(currentCfg);
    const hasKey = Boolean(String(currentCfg.finnhub_api_key || '').trim()), effDemo = currentCfg.market_data_mode === 'demo' || (currentCfg.market_data_mode === 'auto' && !hasKey);
    const tm = $('tab-mode-badge'); tm.textContent = effDemo ? '本地演练' : 'Finnhub 实盘'; tm.className = effDemo ? 'badge warn' : 'badge ok'; renderMetaBadges();
}
function collectConfigFromForm() {
    const raw = schemaForm.read(), out = { finnhub_api_key: $('cfg-finnhub-key').value.trim() };
    SCHEMA_FIELDS.forEach((f) => {
        const v = raw[f.key], def = Engine.DEFAULT_CONFIG[f.key];
        out[f.key] = f.type === 'bool' ? Boolean(v) : (f.type === 'number' ? (f.int ? Math.round(clamp(v, f.min, f.max, def)) : clamp(v, f.min, f.max, def)) : (f.maxLen ? (String(v ?? '').trim() || (f.key === 'hud_title' ? def : '')).slice(0, f.maxLen) : (v ?? def)));
    });
    return out;
}
function renderMetaBadges() {
    if (!currentMeta) return;
    const title = currentMeta.name || currentMeta.plugin_name, hasKey = Boolean(String(currentCfg.finnhub_api_key || '').trim());
    $('plugin-title').textContent = title; document.title = `${title} · 控制面板`;
    if (currentMeta.description) $('plugin-desc').textContent = currentMeta.description;
    $('obs-url-code').textContent = resolveObsUrl(currentMeta);
    $('plugin-badges').replaceChildren(makeBadge(`v${currentMeta.version}`, 'accent'), makeBadge('16:9 HUD', 'accent'), makeBadge(hasKey ? 'Finnhub Key 已配置' : '当前无 Key (自动演练)', hasKey ? 'ok' : 'warn'));
}
function renderAccounts() {
    const ranked = Engine.computeLeaderboard(accountsMap, quotesMap, currentCfg), listEl = $('accounts-list');
    $('tab-accounts-count').textContent = String(ranked.length); $('accounts-summary-line').textContent = `共 ${ranked.length} 位已开户交易员（资产实时重算）`;
    if (!ranked.length) return listEl.replaceChildren(el('div', 'item-card muted', '暂无玩家账户，可通过“弹幕演练器”或直播间弹幕开户下单。'));
    listEl.replaceChildren(...ranked.map((r) => {
        const gm = Engine.priorityToGuardMeta(r.guardPriority), holdDesc = r.holdings.length ? r.holdings.map((h) => `${h.side === 'short' ? '[空]' : '[多]'}${h.ticker}×${Engine.formatShares(h.shares)} (${Engine.formatPct(h.pnlPct)})`).join(' · ') : '空仓';
        return el('div', 'item-card', el('div', 'item-main',
            el('div', 'row', el('strong', '', `#${r.rank} ${r.name}`), gm.priority > 0 && makeBadge(`${gm.icon} ${gm.label}`, 'warn'), r.uid > 0 && makeBadge(`UID ${r.uid}`), r.liquidationCount > 0 && makeBadge(`爆仓 ${r.liquidationCount} 次`, 'err')),
            el('div', 'muted', `总资产 ${Engine.formatUsd(r.totalEquity)} · 收益 ${Engine.formatPct(r.pnlPct)} · 现金 ${Engine.formatUsd(r.cash)} · ${holdDesc}`)),
            el('button', { type: 'button', className: 'small danger', dataset: { action: 'del-account', key: r.key, name: r.name } }, '删除账户'));
    }));
}
function renderTelemetry() {
    const hb = $('runtime-hud-badge'), tl = $('telemetry-line');
    if (runtimeTelemetry) {
        const t = runtimeTelemetry; hb.textContent = t.mode === 'demo' ? '展示端在线 · 演练模式' : `展示端在线 · ${t.apiState}${t.wsState === 'open' ? ' + WS' : ''}`;
        hb.className = t.apiState === 'invalid_key' || t.apiState === 'rate_limited' ? 'badge warn' : 'badge ok';
        tl.textContent = `模式: ${t.mode} | WS: ${t.wsState} (${t.wsSubscribedCount || 0} 标的) | 近1分钟 REST: ${t.requestsLastMin || 0}/${t.maxReqPerMin || 54}`;
    } else { hb.textContent = '等待连接展示端'; hb.className = 'badge warn'; tl.textContent = '尚未收到展示端上报数据（请打开 /us-stock-hud/）'; }
    if (runtimeFocus) {
        const lk = runtimeFocus.activeLock;
        $('focus-queue-box').textContent = (lk ? `当前锁定: ${lk.symbol} (${lk.ownerName} Lv${lk.priority})` : `当前自动轮换: ${runtimeFocus.currentFocus}`) + ((runtimeFocus.queueLength || 0) > 0 ? ` · 排队中 (${runtimeFocus.queueLength}): ${(runtimeFocus.queue || []).map((q) => `${q.symbol}(${q.ownerName}:Lv${q.priority})`).join(', ')}` : ' · 队列空闲');
    }
    $('manage-feed-list').replaceChildren(...(recentFeed.length ? recentFeed.slice(0, 12).map((ev) => el('div', 'item-card', el('span', '', `[${ev.type || 'trade'}] ${ev.name || '观众'}：${ev.summary || ''}`), el('span', 'muted', ev.snapshotText || Dambo.utils.formatClockTime(ev.ts)))) : [el('div', 'item-card muted', '暂无成交或查股记录')]));
    const syms = Array.from(quotesMap.keys()).sort(); $('tab-quotes-count').textContent = String(syms.length);
    $('manage-quotes-grid').replaceChildren(...(syms.length ? syms.map((s) => { const q = quotesMap.get(s); return el('div', 'q-tile', el('div', 'between', el('strong', '', s), makeBadge(Engine.formatPct(q.dp), Number(q.dp) >= 0 ? 'ok' : 'err')), el('div', 'q-price', Engine.formatPrice(q.c)), el('div', 'muted', String(q.source || 'cache'))); }) : [el('div', 'item-card muted', '暂无行情缓存')]));
}

const sendControl = (p) => Dambo.memory.set('control', 'command', { ...p, nonce: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}` }).then(() => true).catch((e) => { handleApiError(e, '发送控制指令失败'); return false; });
const sendSim = async (item, msg) => { if (await sendControl({ action: 'sim_danmaku', item: { kind: 'chat', timestamp: Date.now(), ...item } })) showToast(msg); };
const runSymCtrl = async (action, extra, okMsg) => { const s = Engine.normalizeTicker($('ctrl-symbol').value); if (!s) return showToast('请输入合法美股代码', true); if (await sendControl({ action, symbol: s, ...extra })) showToast(okMsg(s)); };

createArmedConfirmButton($('reset-season-btn'), { armedText: '再次点击确认清空全部账户！', timeoutMs: 4000, onConfirm: async () => { try { await Dambo.storage.clearNamespace('accounts'); await Dambo.storage.clearNamespace('state').catch(() => {}); accountsMap.clear(); renderAccounts(); showToast('新赛季已开启，全部玩家账本已清空'); } catch (e) { handleApiError(e, '重置赛季失败'); } } });

const TABS = ['config', 'sim', 'accounts', 'telemetry'];
delegateActions($('manage-root'), {
    'switch-tab': (b) => { TABS.forEach((k) => $(`panel-${k}`).classList.toggle('hidden', k !== b.dataset.tab)); document.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('active', t === b)); },
    'copy-obs': () => copyText(resolveObsUrl(currentMeta), '挂件链接'), 'copy-obs-transparent': () => copyText(resolveObsUrl(currentMeta, { bg_mode: 'transparent' }), '纯透明挂件链接'),
    'copy-contract': async () => { try { const md = String((await Dambo.plugin.contract())?.contract_markdown || ''); if (!md) return showToast('契约内容为空', true); await copyText(md, 'AI 联动契约'); } catch (e) { handleApiError(e, '复制契约失败'); } },
    'reload-all': () => loadAll(), 'open-scenes': () => window.open('/admin/scene/', '_blank', 'noopener'),
    'toggle-key': (b) => { const k = $('cfg-finnhub-key'), p = k.type === 'password'; k.type = p ? 'text' : 'password'; b.textContent = p ? '隐藏' : '显示'; },
    'save-key': async () => { try { await Dambo.config.set('finnhub_api_key', $('cfg-finnhub-key').value.trim()); showToast('Finnhub API Key 已保存并热同步'); } catch (e) { handleApiError(e, '保存 Key 失败'); } },
    'test-key': async () => {
        const resEl = $('key-test-result'), key = $('cfg-finnhub-key').value.trim(); if (!key) { resEl.textContent = '请先输入 Finnhub API Key'; return; }
        resEl.textContent = '正在请求 Finnhub AAPL 实时报价…';
        try {
            const res = await fetch('https://finnhub.io/api/v1/quote?symbol=AAPL&token=' + encodeURIComponent(key));
            if (res.status === 401 || res.status === 403) { resEl.textContent = `认证失败 (HTTP ${res.status})`; return; }
            if (res.status === 429) { resEl.textContent = '触发限流 (HTTP 429)，请 30 秒后重试'; return; }
            const d = await res.json(); resEl.textContent = Number(d?.c) > 0 ? `连通成功！AAPL 当前价 ${Engine.formatPrice(d.c)} (${Engine.formatPct(d.dp)})` : '请求成功但未返回有效价格';
        } catch (e) { resEl.textContent = '网络请求失败：' + (e?.message || '请检查网络'); }
    },
    'save-all-cfg': async () => { try { const p = collectConfigFromForm(); await Dambo.config.set(p); populateConfigForm(p); showToast('全部参数已保存并热更新至 HUD'); } catch (e) { handleApiError(e, '保存配置失败'); } },
    'reset-all-cfg': async () => { try { await Dambo.config.reset(); populateConfigForm(await Dambo.config.get()); showToast('已恢复全部默认参数'); } catch (e) { handleApiError(e, '恢复默认失败'); } },
    'sim-preset': async (b) => {
        const p = PRESETS[b.dataset.preset]; if (!p) return; const [uid, uname, medal, lv, guard, content] = p;
        $('sim-uid').value = String(uid); $('sim-uname').value = uname; $('sim-medal-name').value = medal; $('sim-medal-lv').value = String(lv); $('sim-guard-level').value = guard; $('sim-content').value = content;
        await sendSim({ uid, uname, medal_name: medal || undefined, medal_level: lv || undefined, guard_level: Number(guard) > 0 ? Number(guard) : undefined, content }, `已发送演练弹幕：${uname} -> ${content}`);
    },
    'ctrl-pin': () => runSymCtrl('pin_focus', {}, (s) => `已切换主图焦点至 ${s}`), 'ctrl-pump': () => runSymCtrl('price_shock', { pct: 48 }, (s) => `已触发 ${s} 暴涨 +48% 演练`),
    'ctrl-dump': () => runSymCtrl('price_shock', { pct: -25 }, (s) => `已触发 ${s} 暴跌 -25% 演练`),
    'ctrl-clear-feed': async () => { if (await sendControl({ action: 'clear_feed' })) { recentFeed = []; renderTelemetry(); showToast('已清空成交流水展示'); } },
    'del-account': async (b) => { try { await Dambo.storage.delete('accounts', b.dataset.key); accountsMap.delete(b.dataset.key); renderAccounts(); showToast(`已删除账户 ${b.dataset.name}`); } catch (e) { handleApiError(e, '删除账户失败'); } },
});

$('scene-select')?.addEventListener('change', (e) => { const ref = e.target.value.trim(); if (!ref) return; const u = new URL(window.location.href); u.searchParams.set('scene', ref); window.location.assign(u.toString()); });
$('sim-danmaku-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const content = $('sim-content').value.trim(); if (!content) return;
    const medal = $('sim-medal-name').value.trim(), guard = Number($('sim-guard-level').value || 0);
    await sendSim({ uid: Math.max(0, Math.floor(Number($('sim-uid').value || 0))), uname: $('sim-uname').value.trim() || '测试玩家', medal_name: medal || undefined, medal_level: medal ? Math.max(0, Math.floor(Number($('sim-medal-lv').value || 0))) : undefined, guard_level: guard > 0 ? guard : undefined, content }, `已推送测试弹幕：${content}`);
});
$('adjust-cash-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const name = $('adj-name').value.trim(); if (!name) return;
    const player = { uid: Math.max(0, Math.floor(Number($('adj-uid').value || 0))), uname: name }, key = Engine.accountKeyForPlayer(player), val = Number($('adj-val').value || 0), guardOv = $('adj-guard').value;
    const ex = accountsMap.get(key), acct = ex ? { ...JSON.parse(JSON.stringify(ex)), name } : Engine.createInitialAccount(player, 0, currentCfg, Date.now());
    acct.cash = Engine.roundMoney(Math.max(0, $('adj-op').value === 'set' ? val : Number(acct.cash || 0) + val)); acct.updated_at = Date.now();
    try {
        if (guardOv !== '') { const pri = Number(guardOv); acct.guard_priority = pri; if (pri === 0) { await Dambo.storage.delete('guard_overrides', key); guardOverridesMap.delete(key); } else { await Dambo.storage.set('guard_overrides', key, pri); guardOverridesMap.set(key, pri); } }
        await Dambo.storage.set('accounts', key, acct); accountsMap.set(key, acct); renderAccounts(); showToast(`已更新玩家 ${name} 账户`);
    } catch (err) { handleApiError(err, '更新账户失败'); }
});

const fillMap = (m, obj, fn) => { m.clear(); Object.entries(obj || {}).forEach(([k, v]) => m.set(k, fn ? fn(v) : v)); };
async function loadAll() {
    try {
        await loadSceneSelector();
        if (!cfgWatchBound) { cfgWatchBound = true; Dambo.config.watch(() => Dambo.config.get().then(populateConfigForm).catch(() => {})); }
        const [meta, cfg, accts, guards, quotes, rt] = await Promise.all([Dambo.plugin.meta({ force: true }), Dambo.config.get(), Dambo.storage.list('accounts').catch(() => ({})), Dambo.storage.list('guard_overrides').catch(() => ({})), Dambo.memory.list('quotes').catch(() => ({})), Dambo.memory.list('runtime').catch(() => ({}))]);
        currentMeta = meta; populateConfigForm(cfg); fillMap(accountsMap, accts); fillMap(guardOverridesMap, guards, Number); fillMap(quotesMap, quotes);
        runtimeTelemetry = rt?.telemetry || null; runtimeFocus = rt?.focus || null; if (Array.isArray(rt?.recent_feed)) recentFeed = rt.recent_feed;
        renderMetaBadges(); renderAccounts(); renderTelemetry();
    } catch (err) { handleApiError(err, '加载控制台数据失败'); }
}
Dambo.storage.watch('accounts', (ev) => {
    if (!ev) return;
    if (ev.op === 'clear') accountsMap.clear(); else if (ev.op === 'delete' && Array.isArray(ev.keys)) ev.keys.forEach((k) => accountsMap.delete(k)); else if (ev.values) Object.entries(ev.values).forEach(([k, v]) => accountsMap.set(k, v)); else return Dambo.storage.list('accounts').then((all) => { fillMap(accountsMap, all); renderAccounts(); }).catch(() => {});
    renderAccounts();
});
Dambo.memory.watch('quotes', (ev) => { if (!ev?.values) return; Object.entries(ev.values).forEach(([k, v]) => quotesMap.set(k, v)); renderAccounts(); renderTelemetry(); });
Dambo.memory.watch('runtime', (ev) => { if (!ev?.values) return; if (ev.values.telemetry) runtimeTelemetry = ev.values.telemetry; if (ev.values.focus) runtimeFocus = ev.values.focus; if (Array.isArray(ev.values.recent_feed)) recentFeed = ev.values.recent_feed; renderTelemetry(); });
Dambo.topics.subscribe('@self', 'trade_feed', (msg) => { if (!msg?.payload) return; recentFeed.unshift(msg.payload); if (recentFeed.length > 30) recentFeed.length = 30; renderTelemetry(); });
loadAll();
