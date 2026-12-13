(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.UsStockChart = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const fmtAxis = (v) => { const n = Number(v || 0); return !Number.isFinite(n) ? '--' : (n >= 1000 ? n.toFixed(1) : (n < 10 ? n.toFixed(3) : n.toFixed(2))); };
    const toRgba = (hex, a) => {
        if (typeof Dambo !== 'undefined' && Dambo?.utils?.hexToRgba) return Dambo.utils.hexToRgba(hex, a);
        const c = String(hex || '').replace('#', '').trim(), f = c.length === 3 ? c.replace(/(.)/g, '$1$1') : c;
        return f.length === 6 ? `rgba(${parseInt(f.slice(0, 2), 16)},${parseInt(f.slice(2, 4), 16)},${parseInt(f.slice(4, 6), 16)},${a})` : `rgba(0,230,118,${a})`;
    };
    const fmtEtShort = (ms) => {
        try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)); }
        catch (_) { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
    };
    const minMax = (arr, fn) => arr.reduce(([lo, hi], it) => { const v = Number(fn ? fn(it) : it); return [Math.min(lo, v), Math.max(hi, v)]; }, [Infinity, -Infinity]);
    const roundRect = (ctx, x, y, w, h, r) => {
        const rad = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + rad, y);
        ctx.arcTo(x + w, y, x + w, y + h, rad); ctx.arcTo(x + w, y + h, x, y + h, rad); ctx.arcTo(x, y + h, x, y, rad); ctx.arcTo(x, y, x + w, y, rad); ctx.closePath();
    };
    const dashedH = (ctx, x1, x2, y, color, dash, lw) => { ctx.save(); ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.restore(); };
    const tracePts = (ctx, pts, xf, yf) => { ctx.beginPath(); pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(xf(i), yf(pt.p)) : ctx.lineTo(xf(i), yf(pt.p)))); };

    function drawIntradayChart(canvas, opts) {
        if (!canvas?.getContext) return;
        const host = canvas.parentElement || canvas, rect = host.getBoundingClientRect();
        const cssW = Math.max(120, Math.floor(rect.width || host.clientWidth || 480)), cssH = Math.max(90, Math.floor(rect.height || host.clientHeight || 220));
        const dpr = Math.min(2, window.devicePixelRatio || 1), tw = Math.floor(cssW * dpr), th = Math.floor(cssH * dpr);
        if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
        const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cssW, cssH);

        const padL = 16, padR = 88, padT = 18, padB = 30, plotW = Math.max(80, cssW - padL - padR), plotH = Math.max(60, cssH - padT - padB);
        const o = opts || {}, q = o.quote || null, series = Array.isArray(o.series) ? o.series : [];
        const colorUp = o.colorUp || '#00E676', colorDown = o.colorDown || '#FF3B30', colorGold = o.colorGold || '#F59E0B';
        const pts = series.length >= 2 ? series : (q?.c > 0 ? [{ t: Date.now() - 3600000, p: q.pc > 0 ? q.pc : q.c }, { t: Date.now(), p: q.c }] : []);
        if (pts.length < 2) { ctx.fillStyle = 'rgba(148, 163, 184, 0.7)'; ctx.font = '600 15px system-ui, -apple-system, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('正在同步实时分时数据…', cssW / 2, cssH / 2); return; }

        const lastIdx = pts.length - 1, latestP = pts[lastIdx].p, prevClose = q?.pc > 0 ? q.pc : pts[0].p, lineColor = latestP >= prevClose ? colorUp : colorDown;
        let [minP, maxP] = minMax(pts, (pt) => pt.p);
        if (prevClose > 0 && Math.abs(prevClose - latestP) / Math.max(latestP, 0.01) < 0.15) { minP = Math.min(minP, prevClose); maxP = Math.max(maxP, prevClose); }
        const avgCost = Number(o.roomStats?.overallAvgCost || 0), avgWithin = avgCost > 0 && Math.abs(avgCost - latestP) / Math.max(latestP, 0.01) <= 0.18;
        if (avgWithin) { minP = Math.min(minP, avgCost); maxP = Math.max(maxP, avgCost); }
        const padSpan = (maxP - minP) > 0 ? (maxP - minP) * 0.16 : Math.max(latestP * 0.008, 0.25);
        minP -= padSpan; maxP += padSpan;
        const span = Math.max(maxP - minP, 0.0001), yFor = (p) => padT + ((maxP - p) / span) * plotH, xFor = (i) => padL + (i / lastIdx) * plotW;

        ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)'; ctx.fillStyle = 'rgba(148, 163, 184, 0.72)'; ctx.font = '600 14px "SF Mono", Menlo, Consolas, monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        for (let g = 0; g <= 4; g++) { const r = g / 4, y = padT + r * plotH; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke(); ctx.fillText(fmtAxis(maxP - r * span), padL + plotW + 8, y); }
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        [0, Math.floor(lastIdx * 0.33), Math.floor(lastIdx * 0.66), lastIdx].forEach((idx) => { const x = xFor(idx); ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke(); ctx.fillText(`${fmtEtShort(pts[idx].t)} ET`, Math.max(padL + 24, Math.min(padL + plotW - 20, x)), padT + plotH + 7); });

        if (prevClose > 0 && prevClose >= minP && prevClose <= maxP) {
            const pcY = yFor(prevClose); dashedH(ctx, padL, padL + plotW, pcY, 'rgba(148, 163, 184, 0.45)', [4, 4], 1.2);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.85)'; ctx.font = '600 14px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
            ctx.fillText(`昨收 ${fmtAxis(prevClose)}`, padL + plotW - 6, pcY - 3);
        }
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, toRgba(lineColor, 0.30)); grad.addColorStop(0.75, toRgba(lineColor, 0.06)); grad.addColorStop(1, toRgba(lineColor, 0.0));
        tracePts(ctx, pts, xFor, yFor); ctx.lineTo(xFor(lastIdx), padT + plotH); ctx.lineTo(xFor(0), padT + plotH); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
        tracePts(ctx, pts, xFor, yFor); ctx.strokeStyle = lineColor; ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();

        if (avgCost > 0) {
            const avgY = avgWithin ? yFor(avgCost) : (avgCost > maxP ? padT + 14 : padT + plotH - 14), arrow = !avgWithin ? (avgCost > maxP ? '▲ ' : '▼ ') : '';
            dashedH(ctx, padL, padL + plotW, avgY, colorGold, [7, 5], 1.8);
            const text = `${arrow}全服玩家平均持仓成本价 $${fmtAxis(avgCost)}`; ctx.font = '700 14px system-ui, -apple-system, sans-serif';
            const pw = ctx.measureText(text).width + 18, ph = 26, px = padL + plotW - pw - 8, py = Math.max(padT + 4, Math.min(padT + plotH - ph - 4, avgY - ph - 4));
            roundRect(ctx, px, py, pw, ph, 6); ctx.fillStyle = 'rgba(17, 24, 39, 0.92)'; ctx.fill(); ctx.strokeStyle = colorGold; ctx.lineWidth = 1.2; ctx.stroke();
            ctx.fillStyle = colorGold; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, px + 9, py + ph / 2);
        }
        const lx = xFor(lastIdx), ly = yFor(latestP), tagY = Math.max(padT + 12, Math.min(padT + plotH - 12, ly));
        ctx.beginPath(); ctx.arc(lx, ly, 7, 0, Math.PI * 2); ctx.fillStyle = toRgba(lineColor, 0.25); ctx.fill();
        ctx.beginPath(); ctx.arc(lx, ly, 3.6, 0, Math.PI * 2); ctx.fillStyle = lineColor; ctx.fill();
        roundRect(ctx, padL + plotW + 4, tagY - 12, padR - 8, 24, 5); ctx.fillStyle = lineColor; ctx.fill();
        ctx.fillStyle = '#060A12'; ctx.font = '700 14px "SF Mono", Menlo, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(fmtAxis(latestP), padL + plotW + 4 + (padR - 8) / 2, tagY);
    }

    function renderSparkline(svgEl, prices, isUp, colorUp, colorDown) {
        if (!svgEl) return;
        const w = 96, h = 30; svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`); svgEl.setAttribute('preserveAspectRatio', 'none');
        const pts = Array.isArray(prices) && prices.length >= 2 ? prices : [100, 100], [minP, maxP] = minMax(pts), span = maxP - minP || Math.max(minP * 0.01, 0.01);
        const coords = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(3 + ((maxP - Number(p)) / span) * (h - 6)).toFixed(1)}`);
        const stroke = isUp ? (colorUp || '#00E676') : (colorDown || '#FF3B30');
        const mk = (tag, attrs) => { const n = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
        svgEl.replaceChildren(mk('polygon', { points: [`0,${h}`, ...coords, `${w},${h}`].join(' '), fill: toRgba(stroke, 0.16) }), mk('polyline', { points: coords.join(' '), fill: 'none', stroke, 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return { drawIntradayChart, renderSparkline };
});
