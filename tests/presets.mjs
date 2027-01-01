// Run from the repo root with Node 20+. No network, browser or database needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const requests = [], writes = [], pending = [];
const platform = {
    onEvent() {},
    async request(method, path, body) {
        if (path.endsWith('/presets')) return { presets: ['a', 'b'] };
        if (method === 'PUT') {
            writes.push({ path, entries: body.entries });
            return {};
        }
        if (!path.startsWith('/plugins/%40self')) throw Error(path);
        requests.push(path);
        const name = new URL(path, 'http://localhost').searchParams.get('preset') || 'default';
        if (name === 'broken') throw Error('failed to load preset');
        if (name === 'a') await new Promise(resolve => pending.push(resolve));
        return { config: { label: { value: name }, other: { value: name + '-only' }, inherited: { value: 'base', overridden: false } } };
    },
};
globalThis.PekvWeb = { createPlatformClient: () => platform };
const sdk = createRequire(import.meta.url)('../dambo-core/assets/dambo.js');
let label;
const nodes = {};
function el(tag, attrs) {
    const node = {
        ...attrs, style: {}, classList: { toggle() {}, remove() {} },
        appendChild() {}, replaceChildren(...children) { this.options = children; },
        addEventListener(event, fn) { this[event] = fn; },
    };
    if (node.id) nodes[node.id] = node;
    if (tag === 'input' && node.type === 'text' && !label) label = node;
    return node;
}
globalThis.document = { createElement: el };
globalThis.location = new URL('http://localhost/test/s');
globalThis.window = { location, addEventListener() {}, Dambo: { ...sdk, utils: { el, resolveLocale: () => 'en' } } };
const source = readFileSync(new URL('../dambo-core/assets/shared/manage-kit.js', import.meta.url));
const { mountSchemaManagePage, bindRoomBadge } = await import('data:text/javascript;base64,' + source.toString('base64'));
const page = await mountSchemaManagePage({ root: el('main'), fields: [{key:'label'}, {key:'other'}, {key:'inherited'}] });
const first = page.loadPreset('a');
assert.equal(nodes['btn-save'].disabled, true);
await page.loadPreset('b');
pending.forEach(resolve => resolve());
await first;
assert.equal(page.getPreset(), 'b');
assert.equal(label.value, 'b', 'a late result must not replace the active form');
assert.deepEqual(requests, ['/plugins/%40self', '/plugins/%40self?preset=a', '/plugins/%40self?preset=b']);
await nodes['btn-save'].click();
assert.equal(writes.length, 0, 'an unchanged preset must keep inheriting');
label.value = 'edited';
label.onInput();
assert.equal(page.getDraft().label, 'edited');
await nodes['btn-save'].click();
assert.deepEqual(writes, [{ path: '/plugins/%40self/config?preset=b', entries: { label: { value: 'edited' } } }]);
// Saving a snapshot must not overwrite edits made while the request is pending.
label.value = 'first';
label.onInput();
const saving = nodes['btn-save'].click();
label.value = 'second';
label.onInput();
await saving;
assert.equal(label.value, 'second');
assert.equal(page.getDraft().label, 'second');
await nodes['btn-save'].click();
assert.deepEqual(writes.map(w => w.entries.label.value), ['edited', 'first', 'second']);
await page.loadPreset('broken');
assert.equal(page.getPreset(), 'b');
assert.equal(label.value, 'second');
assert.equal(nodes['btn-save'].disabled, false);
await nodes['btn-save'].click();
assert.equal(writes.length, 3);

const roomIds = [];
let roomListener, badge;
window.Dambo.connect = () => ({ on(event, callback) {
    assert.equal(event, 'room_state');
    roomListener = callback;
} });
window.Dambo.utils.el = (tag, ...args) => {
    const node = el(tag, ...args);
    if (tag === 'span' && args[0] === 'badge mono') badge = node;
    return node;
};
bindRoomBadge(el('div'), 'none', id => roomIds.push(id));
roomListener({ room_id: 1, room_uname: 'A' });
assert.equal(badge.textContent, 'A (1)');
roomListener({ room_id: 0 });
assert.equal(badge.textContent, 'none');
roomListener({ room_id: 2 });
assert.deepEqual(roomIds, [1, 0, 2]);
console.log('Preset editor and room badge checks passed');
