import { state, getCoins } from "../storage.js";

export function isGameActive(chatId, userId) {
    return Boolean(state.gameSessions?.[`${chatId}:${userId}`]?.active);
}

export function setGameActive(chatId, userId, active) {
    const key = `${chatId}:${userId}`;
    if (active) state.gameSessions[key] = { active: true, at: Date.now() };
    else delete state.gameSessions[key];
}

export function formatDelta(delta) {
    return delta >= 0 ? `+${delta}` : `${delta}`;
}

export function parseBet(rawBet, userId, fallback = 100) {
    const coins = getCoins(userId);
    const token = String(rawBet ?? "").trim().toLowerCase();
    let bet = fallback;
    if (token === "all" || token === "allin") bet = coins;
    else if (token) bet = Number(token);

    if (!Number.isFinite(bet) || bet <= 0) {
        return { ok: false, reason: "Tiền cược không hợp lệ." };
    }
    bet = Math.floor(bet);
    if (bet > coins) {
        return { ok: false, reason: `Thiếu xu (${coins})` };
    }
    return { ok: true, bet, coins };
}

export function buildReplyOptions(replyCtx = {}, overrides = {}) {
    const ctx = replyCtx && typeof replyCtx === "object" ? replyCtx : {};
    return {
        replyToMessageId: ctx.replyToMessageId || "",
        mentionUserId: ctx.mentionUserId || "",
        mentionName: ctx.mentionName || "",
        ...overrides,
    };
}