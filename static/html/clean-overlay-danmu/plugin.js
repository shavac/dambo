import { DEFAULTS, normalizeConfig, applyStyleVars, buildDanmuElement } from './shared.js';

const viewportEl = document.getElementById('danmu-viewport');
const listEl = document.getElementById('danmu-list');
const autoScroll = Dambo.utils.createAutoScroll(listEl, { thresholdPx: 32 });

let runtimeConfig = { ...DEFAULTS };
const recentItems = [];

function isDisplayableChatItem(item) {
    if (!item || typeof item !== 'object') return false;
    const kind = String(item.kind || '');
    if (kind !== 'chat' && !Dambo.utils.isSuperChat(kind)) return false;
    return Boolean(item.emoticon || (typeof item.content === 'string' && item.content.length > 0));
}

function renderItem(item) {
    return buildDanmuElement(item, runtimeConfig, Dambo.utils.renderContent);
}

function pruneOverflow() {
    while (recentItems.length > runtimeConfig.max_items) recentItems.shift();
    while (listEl && listEl.children.length > runtimeConfig.max_items) {
        listEl.removeChild(listEl.firstElementChild);
    }
}

function rerenderRecentItems() {
    if (!listEl) return;
    listEl.replaceChildren();
    const frag = document.createDocumentFragment();
    for (const item of recentItems.slice(-runtimeConfig.max_items)) frag.appendChild(renderItem(item));
    listEl.appendChild(frag);
    autoScroll.schedule();
}

function applyConfig(rawCfg) {
    const prevVis = `${runtimeConfig.show_avatar}|${runtimeConfig.show_medal}|${runtimeConfig.show_guard}`;
    runtimeConfig = normalizeConfig(rawCfg);
    applyStyleVars(document.documentElement, viewportEl, runtimeConfig);
    pruneOverflow();
    const nextVis = `${runtimeConfig.show_avatar}|${runtimeConfig.show_medal}|${runtimeConfig.show_guard}`;
    if (prevVis !== nextVis) rerenderRecentItems();
}

function appendItem(item) {
    if (!listEl || !isDisplayableChatItem(item)) return;
    recentItems.push(item);
    listEl.appendChild(renderItem(item));
    pruneOverflow();
    autoScroll.schedule();
}

applyStyleVars(document.documentElement, viewportEl, runtimeConfig);
if (Dambo.config && typeof Dambo.config.followActive === 'function') {
    Dambo.config.followActive(applyConfig);
}

const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
client.on('snapshot', (snapshotData) => {
    recentItems.length = 0;
    if (listEl) listEl.replaceChildren();
    autoScroll.reset();
    const items = Array.isArray(snapshotData?.items) ? snapshotData.items : [];
    const chats = items.filter(isDisplayableChatItem).slice(-runtimeConfig.max_items);
    const frag = document.createDocumentFragment();
    for (const item of chats) {
        recentItems.push(item);
        frag.appendChild(renderItem(item));
    }
    if (listEl) listEl.appendChild(frag);
    autoScroll.schedule();
});
client.on('event', appendItem);
