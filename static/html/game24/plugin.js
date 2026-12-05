(function () {
    'use strict';
    const U = Dambo.utils;
    const { el, clamp } = U;
    const $ = (id) => document.getElementById(id);

    const qs = new URLSearchParams(window.location.search);
    const hasQ = (k) => qs.has(k);
    const cfg = {
        timeoutSec: Math.max(0, Number(U.getQueryParam('timeout', '300')) || 0),
        solvableOnly: U.getQueryBool('solvable_only', false),
        settleHoldMs: Math.max(1000, Math.round((Number(U.getQueryParam('settle_time', '3.5')) || 3.5) * 1000)),
        skipHoldMs: Math.max(1000, Math.round((Number(U.getQueryParam('skip_time', '2.5')) || 2.5) * 1000)),
    };
    const USER_COOLDOWN_MS = 400;

    function applyPlatformConfig(c) {
        if (!c || typeof c !== 'object') return;
        if (!hasQ('timeout') && Number.isFinite(c.timeout)) cfg.timeoutSec = Math.max(0, c.timeout);
        if (!hasQ('solvable_only') && typeof c.solvable_only === 'boolean') cfg.solvableOnly = c.solvable_only;
        if (!hasQ('settle_time') && Number.isFinite(c.settle_time)) cfg.settleHoldMs = Math.max(1000, Math.round(c.settle_time * 1000));
        if (!hasQ('skip_time') && Number.isFinite(c.skip_time)) cfg.skipHoldMs = Math.max(1000, Math.round(c.skip_time * 1000));
    }

    const publishRoundEvent = (payload) =>
        Dambo.topics?.publish?.('round', payload, { public: true, description: '扑克24点回合状态与结算播报' }).catch(() => {});

    const SUITS = [
        { symbol: '♠', color: 'suit-black' },
        { symbol: '♥', color: 'suit-red' },
        { symbol: '♣', color: 'suit-black' },
        { symbol: '♦', color: 'suit-red' },
    ];
    const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const FACE_MAP = { A: 1, J: 11, Q: 12, K: 13 };
    const CONN_LABELS = { open: '弹幕已连接', reconnecting: '重连中', closed: '已断开' };

    const dom = {
        round: $('round-label'), conn: $('conn-badge'), timerFill: $('timer-fill'),
        banner: $('banner'), avatar: $('banner-avatar'), title: $('banner-title'), sub: $('banner-sub'),
        cards: $('cards-stage'), toast: $('toast-bar'), lb: $('lb-list'), stats: $('stats-badge'),
    };

    // 精确有理数运算（避免除法浮点精度误差）
    const gcd = (a, b) => { let x = Math.abs(a), y = Math.abs(b); while (y) { const t = x % y; x = y; y = t; } return x || 1; };
    function makeRat(n, d) {
        if (d === 0) return null;
        if (n === 0) return { n: 0, d: 1 };
        const g = gcd(n, d);
        return { n: ((d < 0 ? -1 : 1) * n) / g, d: Math.abs(d) / g };
    }
    const ratAdd = (a, b) => makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
    const ratSub = (a, b) => makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
    const ratMul = (a, b) => makeRat(a.n * b.n, a.d * b.d);
    const ratDiv = (a, b) => (b.n === 0 ? null : makeRat(a.n * b.d, a.d * b.n));
    const isTarget24 = (r) => r !== null && r.d === 1 && r.n === 24;
    const formatRat = (r) => (!r ? 'NaN' : r.d === 1 ? String(r.n) : `${r.n}/${r.d}`);

    function stripOuterParens(expr) {
        if (!expr || expr[0] !== '(' || expr[expr.length - 1] !== ')') return expr;
        let depth = 0;
        for (let i = 0; i < expr.length - 1; i++) {
            if (expr[i] === '(') depth++;
            else if (expr[i] === ')') depth--;
            if (depth === 0) return expr;
        }
        return expr.slice(1, -1);
    }

    function solve24(nums) {
        const solutions = new Set();
        function search(items) {
            if (items.length === 1) {
                if (isTarget24(items[0].val)) solutions.add(stripOuterParens(items[0].expr));
                return;
            }
            for (let i = 0; i < items.length; i++) {
                for (let j = 0; j < items.length; j++) {
                    if (i === j) continue;
                    const rest = items.filter((_, k) => k !== i && k !== j);
                    const a = items[i], b = items[j];
                    const candidates = [
                        ...(i < j ? [[ratAdd(a.val, b.val), '+'], [ratMul(a.val, b.val), '×']] : []),
                        [ratSub(a.val, b.val), '-'],
                        [ratDiv(a.val, b.val), '÷'],
                    ];
                    for (const [val, op] of candidates) {
                        if (val) search(rest.concat({ val, expr: `(${a.expr} ${op} ${b.expr})` }));
                    }
                }
            }
        }
        search(nums.map((n) => ({ val: makeRat(n, 1), expr: RANK_LABELS[n] || String(n) })));
        return Array.from(solutions).sort((x, y) => x.length - y.length);
    }

    function normalizeInput(raw) {
        if (typeof raw !== 'string') return '';
        let s = raw.trim()
            .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
            .replace(/[＋]/g, '+').replace(/[－—–]/g, '-').replace(/[×＊xX]/g, '*')
            .replace(/[÷／]/g, '/').replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[＝]/g, '=');
        const eqIdx = s.indexOf('=');
        if (eqIdx !== -1) {
            if (s.slice(eqIdx + 1).trim() !== '24') return '';
            s = s.slice(0, eqIdx).trim();
        }
        return s;
    }

    function tokenizeExpression(expr) {
        if (!expr) return null;
        const tokens = [];
        let hasOp = false, i = 0;
        while (i < expr.length) {
            const ch = expr[i];
            if (/\s/.test(ch)) { i++; continue; }
            if ('+-*/'.includes(ch)) { hasOp = true; tokens.push({ type: 'OP', value: ch }); i++; continue; }
            if (ch === '(' || ch === ')') { tokens.push({ type: ch === '(' ? 'LPAREN' : 'RPAREN', value: ch }); i++; continue; }
            if (/[0-9]/.test(ch)) {
                let numStr = '';
                while (i < expr.length && /[0-9]/.test(expr[i])) numStr += expr[i++];
                if (i < expr.length && /[A-Za-z]/.test(expr[i])) return null;
                const val = Number(numStr);
                if (!Number.isInteger(val) || val < 1 || val > 13) return { error: '只能使用 1~13（A~K）的数字' };
                tokens.push({ type: 'NUM', value: val, raw: numStr });
                continue;
            }
            if (/[A-Za-z]/.test(ch)) {
                let word = '';
                while (i < expr.length && /[A-Za-z0-9]/.test(expr[i])) word += expr[i++];
                const val = FACE_MAP[word.toUpperCase()];
                if (!val) return null;
                tokens.push({ type: 'NUM', value: val, raw: word.toUpperCase() });
                continue;
            }
            return null;
        }
        return hasOp && tokens.length >= 3 ? { tokens } : null;
    }

    function validateCandidate(rawContent, targetRanks) {
        const normalized = normalizeInput(rawContent);
        const tokResult = tokenizeExpression(normalized);
        if (!tokResult) return { ignore: true };
        if (tokResult.error) return { ignore: false, valid: false, reason: tokResult.error };

        const { tokens } = tokResult;
        const usedNums = [];
        let pos = 0, divByZero = false;

        function parseExpr() {
            let left = parseTerm();
            while (left && pos < tokens.length && tokens[pos].type === 'OP' && (tokens[pos].value === '+' || tokens[pos].value === '-')) {
                const op = tokens[pos++].value;
                const right = parseTerm();
                if (!right) return null;
                left = op === '+' ? ratAdd(left, right) : ratSub(left, right);
            }
            return left;
        }
        function parseTerm() {
            let left = parseFactor();
            while (left && pos < tokens.length && tokens[pos].type === 'OP' && (tokens[pos].value === '*' || tokens[pos].value === '/')) {
                const op = tokens[pos++].value;
                const right = parseFactor();
                if (!right) return null;
                if (op === '*') left = ratMul(left, right);
                else {
                    const q = ratDiv(left, right);
                    if (!q) { divByZero = true; return null; }
                    left = q;
                }
            }
            return left;
        }
        function parseFactor() {
            if (pos >= tokens.length) return null;
            const tok = tokens[pos];
            if (tok.type === 'NUM') { pos++; usedNums.push(tok.value); return makeRat(tok.value, 1); }
            if (tok.type === 'LPAREN') {
                pos++;
                const inner = parseExpr();
                if (!inner || pos >= tokens.length || tokens[pos].type !== 'RPAREN') return null;
                pos++;
                return inner;
            }
            return null;
        }

        const result = parseExpr();
        if (divByZero) return { ignore: false, valid: false, reason: '除数不能为 0' };
        if (!result || pos !== tokens.length) return { ignore: false, valid: false, reason: '算式语法有误' };
        if (usedNums.length !== targetRanks.length) {
            return { ignore: false, valid: false, reason: `必须恰好使用 4 张牌（当前用了 ${usedNums.length} 个数）` };
        }
        const sortedUsed = usedNums.slice().sort((a, b) => a - b);
        const sortedTarget = targetRanks.slice().sort((a, b) => a - b);
        if (sortedUsed.some((v, idx) => v !== sortedTarget[idx])) {
            return { ignore: false, valid: false, reason: '所用数字与当前牌面不一致' };
        }
        if (!isTarget24(result)) {
            return { ignore: false, valid: false, reason: `计算结果为 ${formatRat(result)} ≠ 24` };
        }
        return { ignore: false, valid: true, prettyExpr: normalized.replace(/\*/g, '×').replace(/\//g, '÷') };
    }

    const state = {
        round: 0, solvedCount: 0, phase: 'INIT', cards: [], solutions: [],
        phaseStartMs: 0, phaseDurationMs: 0, tickTimerId: null,
        scores: new Map(), userLastSubmit: new Map(),
    };

    function drawFourCards() {
        const deck = [];
        for (let rank = 1; rank <= 13; rank++) for (const suit of SUITS) deck.push({ rank, suit });
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        return deck.slice(0, 4);
    }

    const createCardCorner = (rankText, suitSymbol, isBottom) =>
        el('div', isBottom ? 'card-corner bottom' : 'card-corner',
            el('span', { className: 'card-rank', text: rankText }),
            el('span', { className: 'card-suit-sm', text: suitSymbol }));

    function renderCards(cards, solved) {
        dom.cards.replaceChildren(...cards.map((card, idx) => {
            const rankText = RANK_LABELS[card.rank];
            return el(
                'div',
                { className: `poker-card ${card.suit.color}${solved ? ' solved-glow' : ''}`, style: { animationDelay: `${idx * 65}ms` } },
                createCardCorner(rankText, card.suit.symbol, false),
                (card.rank === 1 || card.rank >= 11) && el('span', { className: 'card-royal-tag', text: `${rankText}=${card.rank}` }),
                el('div', 'card-center', el('span', { className: 'card-suit-lg', text: card.suit.symbol })),
                createCardCorner(rankText, card.suit.symbol, true)
            );
        }));
    }

    function setBanner(phaseClass, titleText, subText, avatarItem) {
        dom.banner.className = `banner ${phaseClass}`;
        dom.title.textContent = titleText;
        dom.sub.textContent = subText;
        if (avatarItem) {
            dom.avatar.src = U.createAvatar(avatarItem, 'banner-avatar').src;
            dom.avatar.classList.remove('hidden');
        } else {
            dom.avatar.classList.add('hidden');
            dom.avatar.removeAttribute('src');
        }
    }

    const setToast = (text, tone) => { dom.toast.textContent = text; dom.toast.className = tone ? `toast-bar ${tone}` : 'toast-bar'; };
    const updateStats = () => { dom.stats.textContent = `已开 ${state.round} 局 · 答对 ${state.solvedCount} 局`; };

    function updateLeaderboard(player) {
        const key = player.uid > 0 ? `uid:${player.uid}` : `name:${player.uname}`;
        const prev = state.scores.get(key) || { uname: player.uname, score: 0 };
        prev.uname = player.uname || prev.uname;
        prev.score += 1;
        state.scores.set(key, prev);
        Dambo.memory?.set?.('scores', key, { uname: prev.uname, score: prev.score }).catch(() => {});

        const top = Array.from(state.scores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
        dom.lb.replaceChildren(
            ...(top.length === 0
                ? [el('span', { className: 'lb-empty', text: '暂无得分' })]
                : top.map((entry, idx) =>
                    el('span', 'lb-chip',
                        el('span', { className: 'lb-chip-name', text: `#${idx + 1} ${entry.uname}` }),
                        el('span', { className: 'lb-chip-score', text: `${entry.score}分` }))))
        );
    }

    function stopTickLoop() {
        if (state.tickTimerId !== null) { clearInterval(state.tickTimerId); state.tickTimerId = null; }
    }

    function startPhaseTimer(durationMs, onTick, onComplete) {
        stopTickLoop();
        state.phaseStartMs = Date.now();
        state.phaseDurationMs = durationMs;
        if (durationMs <= 0) {
            dom.timerFill.style.width = '100%';
            dom.timerFill.className = 'timer-fill';
            return;
        }
        state.tickTimerId = setInterval(() => {
            const remaining = Math.max(0, durationMs - (Date.now() - state.phaseStartMs));
            const ratio = clamp(remaining / durationMs, 0, 1, 0);
            dom.timerFill.style.width = `${(ratio * 100).toFixed(1)}%`;
            if (onTick) onTick(remaining, ratio);
            if (remaining <= 0) { stopTickLoop(); if (onComplete) onComplete(); }
        }, 120);
    }

    function startNextRound() {
        stopTickLoop();
        state.round += 1;
        dom.round.textContent = `第 ${state.round} 局`;
        updateStats();

        let cards = drawFourCards();
        let solutions = solve24(cards.map((c) => c.rank));
        if (cfg.solvableOnly) {
            for (let guard = 0; solutions.length === 0 && guard < 120; guard++) {
                cards = drawFourCards();
                solutions = solve24(cards.map((c) => c.rank));
            }
        }
        state.cards = cards;
        state.solutions = solutions;
        renderCards(cards, false);

        const handSummary = cards.map((c) => `${c.suit.symbol}${RANK_LABELS[c.rank]}`).join('  ');
        const roundCards = cards.map((c) => RANK_LABELS[c.rank]);

        if (solutions.length === 0) {
            state.phase = 'UNSOLVABLE';
            publishRoundEvent({ event: 'unsolvable', round: state.round, cards: roundCards });
            dom.timerFill.className = 'timer-fill auto-skip';
            dom.timerFill.style.width = '100%';
            setBanner('state-unsolvable', `本局牌面（${handSummary}）无解！`, '系统校验无可行 24 点解法，正在自动切换下一题…', null);
            setToast('⚠️ 本手牌无解，即将自动发下一题', 'warn');
            startPhaseTimer(cfg.skipHoldMs, (rem) => { dom.sub.textContent = `本手牌无解，${(rem / 1000).toFixed(1)}s 后自动切换下一题…`; }, startNextRound);
            return;
        }

        state.phase = 'PLAYING';
        const timeoutSec = cfg.timeoutSec;
        publishRoundEvent({ event: 'start', round: state.round, cards: roundCards, solution_count: solutions.length, timeout_sec: timeoutSec });
        dom.timerFill.className = 'timer-fill';
        dom.timerFill.style.width = '100%';
        setBanner('state-playing', `当前牌面：${handSummary}（共 ${solutions.length} 种解法）`, `${timeoutSec > 0 ? `限时 ${timeoutSec}s` : '不限时'} · 弹幕发送算式抢答！首位解出自动切题`, null);
        setToast('💡 弹幕发送如 (3+3)×(8-4) 即可作答，首位算对自动切下一题', '');

        if (timeoutSec > 0) {
            startPhaseTimer(timeoutSec * 1000, (rem) => {
                const sec = Math.ceil(rem / 1000);
                dom.sub.textContent = `剩余 ${sec}s · 弹幕发送算式抢答！`;
                if (sec <= 10) dom.timerFill.classList.add('warning');
            }, handleRoundTimeout);
        }
    }

    function scheduleNextAfterHold(holdMs) {
        startPhaseTimer(holdMs, (rem) => { dom.sub.textContent = `${(rem / 1000).toFixed(1)}s 后自动切换下一题…`; }, startNextRound);
    }

    function handleRoundSolved(player, prettyExpr) {
        if (state.phase !== 'PLAYING') return;
        state.phase = 'SOLVED';
        state.solvedCount += 1;
        updateStats();
        renderCards(state.cards, true);
        updateLeaderboard(player);
        publishRoundEvent({ event: 'solved', round: state.round, winner: { uid: player.uid || 0, uname: player.uname || '观众' }, expr: prettyExpr, cards: state.cards.map((c) => RANK_LABELS[c.rank]) });
        dom.timerFill.className = 'timer-fill';
        dom.timerFill.style.width = '100%';
        setBanner('state-solved', `🎉 ${player.uname} 抢答成功：${prettyExpr} = 24`, `${(cfg.settleHoldMs / 1000).toFixed(1)}s 后自动切换下一题…`, player);
        setToast(`✅ ${player.uname} 解出 ${prettyExpr} = 24（+1分）`, 'success');
        scheduleNextAfterHold(cfg.settleHoldMs);
    }

    function handleRoundTimeout() {
        if (state.phase !== 'PLAYING') return;
        state.phase = 'TIMEOUT';
        const sample = state.solutions[0] || '无';
        publishRoundEvent({ event: 'timeout', round: state.round, sample, cards: state.cards.map((c) => RANK_LABELS[c.rank]) });
        dom.timerFill.className = 'timer-fill warning';
        dom.timerFill.style.width = '100%';
        setBanner('state-timeout', `⏰ 时间到！参考解法：${sample} = 24`, `${(cfg.settleHoldMs / 1000).toFixed(1)}s 后自动切换下一题…`, null);
        setToast(`📖 本轮无人解出，参考解：${sample} = 24`, 'warn');
        scheduleNextAfterHold(cfg.settleHoldMs);
    }

    function processSubmission(player, rawText) {
        if (state.phase !== 'PLAYING') return;
        const check = validateCandidate(rawText, state.cards.map((c) => c.rank));
        if (check.ignore) return;
        const userKey = player.uid > 0 ? `uid:${player.uid}` : `name:${player.uname}`;
        const now = Date.now();
        if (now - (state.userLastSubmit.get(userKey) || 0) < USER_COOLDOWN_MS) return;
        state.userLastSubmit.set(userKey, now);
        if (check.valid) handleRoundSolved(player, check.prettyExpr);
        else setToast(`❌ ${player.uname}：${check.reason}`, 'warn');
    }

    const updateConn = (s) => { dom.conn.className = `conn-badge ${s}`; dom.conn.textContent = CONN_LABELS[s] || '连接中'; };
    const client = Dambo.connect({ channel: 'feed', url: U.getQueryParam('ws') || undefined, replaySnapshot: false, showLike: U.getQueryBool('show_like', false) });
    client.on('state', updateConn);
    client.on('room_state', (rs) => { if (rs?.connected) updateConn('open'); });
    client.on('chat', (item, meta) => {
        if (meta?.isSnapshot || !item || typeof item.content !== 'string') return;
        processSubmission({ uid: item.uid || 0, uname: item.uname || '观众', face: item.face || '' }, item.content);
    });

    const loadCfg = () => Dambo.config?.get?.().then(applyPlatformConfig).catch(() => {});
    loadCfg();
    Dambo.config?.watch?.(loadCfg);
    startNextRound();
})();
