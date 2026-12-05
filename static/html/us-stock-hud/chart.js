(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.UsStockChart = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';

    function formatAxisPrice(val) {
        const n = Number(val || 0);
        if (!Number.isFinite(n)) return '--';
        if (n >= 1000) return n.toFixed(1);
        return n < 10 ? n.toFixed(3) : n.toFixed(2);
    }

    function toRgba(hex, alpha) {
        const utils = typeof Dambo !== 'undefined' && Dambo && Dambo.utils;
        if (utils && typeof utils.hexToRgba === 'function') {
            return utils.hexToRgba(hex, alpha);
        }
        const clean = String(hex || '').replace('#', '').trim();
        const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
        if (full.length === 6) {
            const r = parseInt(full.slice(0, 2), 16), g = parseInt(full.slice(2, 4), 16), b = parseInt(full.slice(4, 6), 16);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return `rgba(${r},${g},${b},${alpha})`;
        }
        return `rgba(0, 230, 118, ${alpha})`;
    }

    function formatEtShortTime(tsMs) {
        try {
            return new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false,
            }).format(new Date(tsMs));
        } catch (_) {
            const d = new Date(tsMs);
            return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        }
    }

    function minMax(arr, getVal) {
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < arr.length; i++) {
            const v = Number(getVal ? getVal(arr[i]) : arr[i]);
            if (v < min) min = v;
            if (v > max) max = v;
        }
        return [min, max];
    }

    function drawRoundRectPath(ctx, x, y, w, h, r) {
        const rad = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.arcTo(x + w, y, x + w, y + h, rad);
        ctx.arcTo(x + w, y + h, x, y + h, rad);
        ctx.arcTo(x, y + h, x, y, rad);
        ctx.arcTo(x, y, x + w, y, rad);
        ctx.closePath();
    }

    function drawDashedHLine(ctx, x1, x2, y, color, dash, lineWidth) {
        ctx.save();
        ctx.setLineDash(dash);
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        ctx.restore();
    }

    function tracePoints(ctx, points, xFor, yFor) {
        ctx.beginPath();
        for (let i = 0; i < points.length; i++) {
            const x = xFor(i), y = yFor(points[i].p);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
    }

    function drawIntradayChart(canvas, opts) {
        if (!canvas || typeof canvas.getContext !== 'function') return;
        const host = canvas.parentElement || canvas;
        const rect = host.getBoundingClientRect();
        const cssW = Math.max(120, Math.floor(rect.width || host.clientWidth || 480));
        const cssH = Math.max(90, Math.floor(rect.height || host.clientHeight || 220));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.floor(cssW * dpr), targetH = Math.floor(cssH * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const padL = 16, padR = 88, padT = 18, padB = 30;
        const plotW = Math.max(80, cssW - padL - padR);
        const plotH = Math.max(60, cssH - padT - padB);
        const o = opts || {};
        const quote = o.quote || null;
        const series = Array.isArray(o.series) ? o.series : [];
        const colorUp = o.colorUp || '#00E676', colorDown = o.colorDown || '#FF3B30', colorGold = o.colorGold || '#F59E0B';

        const points = series.length >= 2
            ? series
            : (quote && quote.c > 0 ? [{ t: Date.now() - 3600000, p: quote.pc > 0 ? quote.pc : quote.c }, { t: Date.now(), p: quote.c }] : []);
        if (points.length < 2) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
            ctx.font = '600 15px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('正在同步实时分时数据…', cssW / 2, cssH / 2);
            return;
        }

        const latestP = points[points.length - 1].p;
        const prevClose = quote && quote.pc > 0 ? quote.pc : points[0].p;
        const lineColor = latestP >= prevClose ? colorUp : colorDown;

        let [minP, maxP] = minMax(points, (pt) => pt.p);
        if (prevClose > 0 && Math.abs(prevClose - latestP) / Math.max(latestP, 0.01) < 0.15) {
            minP = Math.min(minP, prevClose);
            maxP = Math.max(maxP, prevClose);
        }

        const avgCost = o.roomStats && Number(o.roomStats.overallAvgCost) > 0 ? Number(o.roomStats.overallAvgCost) : 0;
        const avgWithin = avgCost > 0 && Math.abs(avgCost - latestP) / Math.max(latestP, 0.01) <= 0.18;
        if (avgWithin) {
            minP = Math.min(minP, avgCost);
            maxP = Math.max(maxP, avgCost);
        }

        const rawSpan = maxP - minP;
        const padSpan = rawSpan > 0 ? rawSpan * 0.16 : Math.max(latestP * 0.008, 0.25);
        minP -= padSpan;
        maxP += padSpan;
        const span = Math.max(maxP - minP, 0.0001);
        const yFor = (p) => padT + ((maxP - p) / span) * plotH;
        const xFor = (i) => padL + (i / (points.length - 1)) * plotW;

        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '600 14px "SF Mono", Menlo, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let g = 0; g <= 4; g++) {
            const r = g / 4, y = padT + r * plotH;
            ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
            ctx.fillText(formatAxisPrice(maxP - r * span), padL + plotW + 8, y);
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const lastIdx = points.length - 1;
        [0, Math.floor(lastIdx * 0.33), Math.floor(lastIdx * 0.66), lastIdx].forEach((idx) => {
            const x = xFor(idx);
            ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
            ctx.fillText(`${formatEtShortTime(points[idx].t)} ET`, Math.max(padL + 24, Math.min(padL + plotW - 20, x)), padT + plotH + 7);
        });

        if (prevClose > 0 && prevClose >= minP && prevClose <= maxP) {
            const pcY = yFor(prevClose);
            drawDashedHLine(ctx, padL, padL + plotW, pcY, 'rgba(148, 163, 184, 0.45)', [4, 4], 1.2);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
            ctx.font = '600 14px system-ui, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`昨收 ${formatAxisPrice(prevClose)}`, padL + plotW - 6, pcY - 3);
        }

        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, toRgba(lineColor, 0.30));
        grad.addColorStop(0.75, toRgba(lineColor, 0.06));
        grad.addColorStop(1, toRgba(lineColor, 0.0));
        tracePoints(ctx, points, xFor, yFor);
        ctx.lineTo(xFor(lastIdx), padT + plotH);
        ctx.lineTo(xFor(0), padT + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        tracePoints(ctx, points, xFor, yFor);
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        if (avgCost > 0) {
            const avgY = avgWithin ? yFor(avgCost) : (avgCost > maxP ? padT + 14 : padT + plotH - 14);
            const arrow = !avgWithin ? (avgCost > maxP ? '▲ ' : '▼ ') : '';
            drawDashedHLine(ctx, padL, padL + plotW, avgY, colorGold, [7, 5], 1.8);
            const costText = `${arrow}全服玩家平均持仓成本价 $${formatAxisPrice(avgCost)}`;
            ctx.font = '700 14px system-ui, -apple-system, sans-serif';
            const pillW = ctx.measureText(costText).width + 18, pillH = 26;
            const pillX = padL + plotW - pillW - 8;
            const pillY = Math.max(padT + 4, Math.min(padT + plotH - pillH - 4, avgY - pillH - 4));
            drawRoundRectPath(ctx, pillX, pillY, pillW, pillH, 6);
            ctx.fillStyle = 'rgba(17, 24, 39, 0.92)'; ctx.fill();
            ctx.strokeStyle = colorGold; ctx.lineWidth = 1.2; ctx.stroke();
            ctx.fillStyle = colorGold; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.fillText(costText, pillX + 9, pillY + pillH / 2);
        }

        const lastX = xFor(lastIdx), lastY = yFor(latestP);
        ctx.beginPath(); ctx.arc(lastX, lastY, 7, 0, Math.PI * 2); ctx.fillStyle = toRgba(lineColor, 0.25); ctx.fill();
        ctx.beginPath(); ctx.arc(lastX, lastY, 3.6, 0, Math.PI * 2); ctx.fillStyle = lineColor; ctx.fill();

        const tagY = Math.max(padT + 12, Math.min(padT + plotH - 12, lastY));
        drawRoundRectPath(ctx, padL + plotW + 4, tagY - 12, padR - 8, 24, 5);
        ctx.fillStyle = lineColor; ctx.fill();
        ctx.fillStyle = '#060A12';
        ctx.font = '700 14px "SF Mono", Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatAxisPrice(latestP), padL + plotW + 4 + (padR - 8) / 2, tagY);
    }

    function renderSparkline(svgEl, prices, isUp, colorUp, colorDown) {
        if (!svgEl) return;
        const w = 96, h = 30;
        svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svgEl.setAttribute('preserveAspectRatio', 'none');
        const pts = Array.isArray(prices) && prices.length >= 2 ? prices : [100, 100];
        const [minP, maxP] = minMax(pts);
        const span = maxP - minP || Math.max(minP * 0.01, 0.01);
        const coords = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(3 + ((maxP - Number(p)) / span) * (h - 6)).toFixed(1)}`);
        const strokeColor = isUp ? (colorUp || '#00E676') : (colorDown || '#FF3B30');

        const makeSvg = (tag, attrs) => {
            const node = document.createElementNS(SVG_NS, tag);
            Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
            return node;
        };
        svgEl.replaceChildren(
            makeSvg('polygon', { points: [`0,${h}`, ...coords, `${w},${h}`].join(' '), fill: toRgba(strokeColor, 0.16) }),
            makeSvg('polyline', { points: coords.join(' '), fill: 'none', stroke: strokeColor, 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        );
    }

    return { drawIntradayChart, renderSparkline };
});
