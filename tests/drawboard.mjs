import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Load the browser ES module without changing module resolution for the other scripts.
const file = new URL('../static/html/drawboard/shared.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace('./perfect-freehand.mjs', new URL('perfect-freehand.mjs', file).href);
const { createBackgroundLoader } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const images = [];
globalThis.Image = class { constructor() { images.push(this); } };
let draws = 0;
const loader = createBackgroundLoader(() => draws++);
const select = url => loader.sync({ bg_mode: 'image', bg_image_url: url });
select('a');
select('a');
assert.equal(images.length, 1);
select('b');
select('a');
images[2].onload();
images[0].onload();
images[1].onerror();
assert.equal(loader.image, images[2]);
assert.equal(draws, 1);
select('broken');
images[3].onerror();
assert.equal(loader.image, null);
select('later');
loader.sync({ bg_mode: 'color' });
images[4].onload();
assert.equal(loader.image, null);
assert.equal(draws, 3);
console.log('Drawboard background checks passed');
