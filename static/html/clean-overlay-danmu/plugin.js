import { DEFAULTS, normalizeConfig, applyStyleVars, buildDanmuElement } from './shared.js';

const vp = document.getElementById('danmu-viewport'), list = document.getElementById('danmu-list');
const autoScroll = Dambo.utils.createAutoScroll(list, { thresholdPx: 32 }), recent = [];
let cfg = { ...DEFAULTS };

const isOk = (it) => Boolean(it && typeof it === 'object' && (it.kind === 'chat' || Dambo.utils.isSuperChat(it.kind)) && (it.emoticon || (typeof it.content === 'string' && it.content.length > 0)));
const prune = () => {
    while (recent.length > cfg.max_items) recent.shift();
    while (list && list.children.length > cfg.max_items) list.removeChild(list.firstElementChild);
};
const rerender = () => {
    if (!list) return;
    const frag = document.createDocumentFragment();
    for (const it of recent.slice(-cfg.max_items)) frag.appendChild(buildDanmuElement(it, cfg, Dambo.utils.renderContent));
    list.replaceChildren(frag);
    autoScroll.schedule();
};

applyStyleVars(document.documentElement, vp, cfg);
Dambo.config?.followActive?.((raw) => {
    const prev = `${cfg.show_avatar}|${cfg.show_medal}|${cfg.show_guard}`;
    cfg = normalizeConfig(raw);
    applyStyleVars(document.documentElement, vp, cfg);
    prune();
    if (prev !== `${cfg.show_avatar}|${cfg.show_medal}|${cfg.show_guard}`) rerender();
});

const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
client.on('snapshot', (snap) => {
    recent.length = 0; autoScroll.reset();
    recent.push(...(Array.isArray(snap?.items) ? snap.items : []).filter(isOk).slice(-cfg.max_items));
    rerender();
});
client.on('event', (it) => {
    if (!list || !isOk(it)) return;
    recent.push(it); list.appendChild(buildDanmuElement(it, cfg, Dambo.utils.renderContent));
    prune(); autoScroll.schedule();
});
