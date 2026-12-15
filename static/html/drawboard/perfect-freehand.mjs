/**
 * Pressure-sensitive freehand stroke outline generator
 * Based on the perfect-freehand algorithm (MIT License, Steve Ruiz).
 * Zero dependencies, native ES Module for offline/zero-build use.
 */

const RATE_OF_PRESSURE_CHANGE = 0.275;
const FIXED_PI = Math.PI + 0.0001;

const neg = (a) => [-a[0], -a[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, n) => [a[0] * n, a[1] * n];
const div = (a, n) => [a[0] / n, a[1] / n];
const per = (a) => [a[1], -a[0]];
const dpr = (a, b) => a[0] * b[0] + a[1] * b[1];
const isEqual = (a, b) => a[0] === b[0] && a[1] === b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const dist2 = (a, b) => {
    const dx = a[0] - b[0], dy = a[1] - b[1];
    return dx * dx + dy * dy;
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const uni = (a) => {
    const l = len(a);
    return l === 0 ? [0, 0] : [a[0] / l, a[1] / l];
};
const lrp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const prj = (a, b, c) => add(a, mul(b, c));
const rotAround = (a, c, r) => {
    const s = Math.sin(r), co = Math.cos(r);
    const px = a[0] - c[0], py = a[1] - c[1];
    return [px * co - py * s + c[0], px * s + py * co + c[1]];
};

function getStrokeRadius(size, thinning, pressure, easing = (t) => t) {
    return size * easing(0.5 - thinning * (0.5 - pressure));
}

export function getStrokePoints(points, options = {}) {
    const { streamline = 0.5, size = 16, last: isComplete = false } = options;
    if (!points || points.length === 0) return [];

    const t = 0.15 + (1 - streamline) * 0.85;
    let pts = points.map((p) => (Array.isArray(p) ? [p[0], p[1], p[2] ?? 0.5] : [p.x, p.y, p.pressure ?? 0.5]));

    if (pts.length === 2) {
        const last = pts[1];
        pts = pts.slice(0, -1);
        for (let i = 1; i < 5; i += 1) {
            pts.push([...lrp(pts[0], last, i / 4), last[2]]);
        }
    }
    if (pts.length === 1) {
        pts = [...pts, [pts[0][0] + 1, pts[0][1] + 1, pts[0][2]]];
    }

    const strokePoints = [
        {
            point: [pts[0][0], pts[0][1]],
            pressure: pts[0][2] >= 0 ? pts[0][2] : 0.25,
            vector: [1, 1],
            distance: 0,
            runningLength: 0,
        },
    ];

    let hasReachedMinimumLength = false;
    let runningLength = 0;
    let prev = strokePoints[0];
    const max = pts.length - 1;

    for (let i = 1; i < pts.length; i += 1) {
        const point = isComplete && i === max
            ? [pts[i][0], pts[i][1]]
            : lrp(prev.point, [pts[i][0], pts[i][1]], t);

        if (isEqual(prev.point, point)) continue;
        const distance = dist(point, prev.point);
        runningLength += distance;

        if (i < max && !hasReachedMinimumLength) {
            if (runningLength < size) continue;
            hasReachedMinimumLength = true;
        }

        prev = {
            point,
            pressure: pts[i][2] >= 0 ? pts[i][2] : 0.5,
            vector: uni(sub(prev.point, point)),
            distance,
            runningLength,
        };
        strokePoints.push(prev);
    }

    strokePoints[0].vector = strokePoints[1]?.vector || [0, 0];
    return strokePoints;
}

export function getStrokeOutlinePoints(points, options = {}) {
    const {
        size = 16,
        smoothing = 0.5,
        thinning = 0.5,
        simulatePressure = true,
        easing = (t) => t,
        start = {},
        end = {},
        last: isComplete = false,
    } = options;

    const { cap: capStart = true, easing: taperStartEase = (t) => t * (2 - t) } = start;
    const { cap: capEnd = true, easing: taperEndEase = (t) => --t * t * t + 1 } = end;

    if (points.length === 0 || size <= 0) return [];

    const totalLength = points[points.length - 1].runningLength;
    const taperStart = start.taper === false ? 0 : start.taper === true ? Math.max(size, totalLength) : (start.taper ?? 0);
    const taperEnd = end.taper === false ? 0 : end.taper === true ? Math.max(size, totalLength) : (end.taper ?? 0);
    const minDistance = Math.pow(size * smoothing, 2);

    const leftPts = [];
    const rightPts = [];

    let prevPressure = points.slice(0, 10).reduce((acc, curr) => {
        let pressure = curr.pressure;
        if (simulatePressure) {
            const sp = Math.min(1, curr.distance / size);
            const rp = Math.min(1, 1 - sp);
            pressure = Math.min(1, acc + (rp - acc) * (sp * RATE_OF_PRESSURE_CHANGE));
        }
        return (acc + pressure) / 2;
    }, points[0].pressure);

    let radius = getStrokeRadius(size, thinning, points[points.length - 1].pressure, easing);
    let firstRadius;
    let prevVector = points[0].vector;
    let pl = points[0].point;
    let pr = pl;
    let tl = pl;
    let tr = pr;
    let isDot = false;

    for (let i = 0; i < points.length; i += 1) {
        let { pressure } = points[i];
        const { point, vector, distance, runningLength } = points[i];
        const isLast = i === points.length - 1;

        if (!isLast && totalLength - runningLength < 3) continue;

        if (thinning) {
            if (simulatePressure) {
                const sp = Math.min(1, distance / size);
                const rp = Math.min(1, 1 - sp);
                pressure = Math.min(1, prevPressure + (rp - prevPressure) * (sp * RATE_OF_PRESSURE_CHANGE));
            }
            radius = getStrokeRadius(size, thinning, pressure, easing);
        } else {
            radius = size / 2;
        }

        if (firstRadius === undefined) firstRadius = radius;

        const ts = runningLength < taperStart ? taperStartEase(runningLength / taperStart) : 1;
        const te = totalLength - runningLength < taperEnd ? taperEndEase((totalLength - runningLength) / taperEnd) : 1;
        radius = Math.max(0.01, radius * Math.min(ts, te));

        const nextVector = (!isLast ? points[i + 1] : points[i]).vector;
        const nextDpr = !isLast ? dpr(vector, nextVector) : 1.0;
        const prevDpr = dpr(vector, prevVector);
        const isPointSharpCorner = prevDpr < 0 && !isDot;
        const isNextPointSharpCorner = nextDpr !== null && nextDpr < 0;

        if (isPointSharpCorner || isNextPointSharpCorner) {
            const offset = mul(per(prevVector), radius);
            for (let step = 1 / 13, t = 0; t <= 1; t += step) {
                tl = rotAround(sub(point, offset), point, FIXED_PI * t);
                leftPts.push(tl);
                tr = rotAround(add(point, offset), point, FIXED_PI * -t);
                rightPts.push(tr);
            }
            pl = tl;
            pr = tr;
            if (isNextPointSharpCorner) isDot = true;
            continue;
        }

        isDot = false;
        if (isLast) {
            const offset = mul(per(vector), radius);
            leftPts.push(sub(point, offset));
            rightPts.push(add(point, offset));
            continue;
        }

        const offset = mul(per(lrp(nextVector, vector, nextDpr)), radius);
        tl = sub(point, offset);
        if (i <= 1 || dist2(pl, tl) > minDistance) {
            leftPts.push(tl);
            pl = tl;
        }
        tr = add(point, offset);
        if (i <= 1 || dist2(pr, tr) > minDistance) {
            rightPts.push(tr);
            pr = tr;
        }

        prevPressure = pressure;
        prevVector = vector;
    }

    const firstPoint = points[0].point.slice(0, 2);
    const lastPoint = points.length > 1 ? points[points.length - 1].point.slice(0, 2) : add(points[0].point, [1, 1]);
    const startCap = [];
    const endCap = [];

    if (points.length === 1) {
        if (!(taperStart || taperEnd) || isComplete) {
            const startPt = prj(firstPoint, uni(per(sub(firstPoint, lastPoint))), -(firstRadius || radius));
            const dotPts = [];
            for (let step = 1 / 13, t = step; t <= 1; t += step) {
                dotPts.push(rotAround(startPt, firstPoint, FIXED_PI * 2 * t));
            }
            return dotPts;
        }
    } else {
        if (taperStart || (taperEnd && points.length === 1)) {
            // Tapered start needs no round cap
        } else if (capStart) {
            for (let step = 1 / 13, t = step; t <= 1; t += step) {
                startCap.push(rotAround(rightPts[0], firstPoint, FIXED_PI * t));
            }
        } else {
            const cornersVector = sub(leftPts[0], rightPts[0]);
            const offsetA = mul(cornersVector, 0.5);
            const offsetB = mul(cornersVector, 0.51);
            startCap.push(sub(firstPoint, offsetA), sub(firstPoint, offsetB), add(firstPoint, offsetB), add(firstPoint, offsetA));
        }

        const direction = per(neg(points[points.length - 1].vector));
        if (taperEnd || (taperStart && points.length === 1)) {
            endCap.push(lastPoint);
        } else if (capEnd) {
            const startPt = prj(lastPoint, direction, radius);
            for (let step = 1 / 29, t = step; t < 1; t += step) {
                endCap.push(rotAround(startPt, lastPoint, FIXED_PI * 3 * t));
            }
        } else {
            endCap.push(
                add(lastPoint, mul(direction, radius)),
                add(lastPoint, mul(direction, radius * 0.99)),
                sub(lastPoint, mul(direction, radius * 0.99)),
                sub(lastPoint, mul(direction, radius)),
            );
        }
    }

    return leftPts.concat(endCap, rightPts.reverse(), startCap);
}

export function getStroke(points, options = {}) {
    return getStrokeOutlinePoints(getStrokePoints(points, options), options);
}

export function traceOutlineOnContext(ctx, outline) {
    if (!outline || outline.length < 2) return false;
    ctx.beginPath();
    const first = outline[0];
    const last = outline[outline.length - 1];
    ctx.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
    for (let i = 0; i < outline.length; i += 1) {
        const curr = outline[i];
        const next = outline[(i + 1) % outline.length];
        ctx.quadraticCurveTo(curr[0], curr[1], (curr[0] + next[0]) / 2, (curr[1] + next[1]) / 2);
    }
    ctx.closePath();
    return true;
}
