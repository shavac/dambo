// Dambo Unified SVG Icon Helper — references /sdk/shared/icons.svg sprite symbols.

const SVG_NS = 'http://www.w3.org/2000/svg';
const SPRITE_URL = '/sdk/shared/icons.svg';

export function createIcon(name, size = 14, opts = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(opts.strokeWidth || 2));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (opts.className) svg.setAttribute('class', String(opts.className));

    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `${SPRITE_URL}#icon-${name}`);
    svg.appendChild(use);
    return svg;
}

export function hydrateIcons(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('[data-icon]').forEach((slot) => {
        const name = slot.getAttribute('data-icon');
        if (!name) return;
        const size = Number(slot.getAttribute('data-icon-size') || 14);
        const cls = slot.getAttribute('class') || '';
        const svg = createIcon(name, Number.isFinite(size) && size > 0 ? size : 14, { className: cls });
        slot.replaceWith(svg);
    });
}
