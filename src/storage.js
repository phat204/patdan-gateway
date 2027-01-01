import fs from "fs";
import path from "path";
import { OWNER_ID } from "./config.js";

const DATA_FILE = path.resolve("./data.json");
const GAME_KEYS = ["tx", "kbb", "ds", "nt"];
const GAME_LABELS = {
    tx: "Tài Xỉu",
    kbb: "Kéo Búa Bao",
    ds: "Đoán số",
    nt: "Nối từ",
};

function loadData() {
    try {
        const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
        return {
            friends: new Set((raw.friends || []).map(String)),
            families: new Set((raw.families || []).map(String)),
            muted: new Set((raw.muted || []).map(String)),
            inbox: Array.isArray(raw.inbox) ? raw.inbox : [],
            wallets: raw.wallets && typeof raw.wallets === "object" ? raw.wallets : {},
            peakWallets: raw.peakWallets && typeof raw.peakWallets === "object" ? raw.peakWallets : {},
            stats: raw.stats && typeof raw.stats === "object" ? raw.stats : {},
            games: raw.games && typeof raw.games === "object" ? raw.games : {},
            seen: raw.seen && typeof raw.seen === "object" ? raw.seen : {},
            checkins: raw.checkins && typeof raw.checkins === "object" ? raw.checkins : {},
            gameSessions: raw.gameSessions && typeof raw.gameSessions === "object" ? raw.gameSessions : {},
            wordChains: raw.wordChains && typeof raw.wordChains === "object" ? raw.wordChains : {},
            wordCache: raw.wordCache && typeof raw.wordCache === "object" ? raw.wordCache : {},
            chatCoinMeta: raw.chatCoinMeta && typeof raw.chatCoinMeta === "object" ? raw.chatCoinMeta : {},
            txHistory: Array.isArray(raw.txHistory) ? raw.txHistory : [],
        };
    } catch {
        return {
            friends: new Set(),
            families: new Set(),
            muted: new Set(),
            inbox: [],
            wallets: {},
            peakWallets: {},
            stats: {},
            games: {},
            seen: {},
            checkins: {},
            gameSessions: {},
            wordChains: {},
            wordCache: {},
            chatCoinMeta: {},
            txHistory: [],
        };
    }
}

export const state = loadData();
export const startedAt = Date.now();

export const health = {
    lastApiOk: true,
    lastApiErr: "",
};

export function setApiHealth(ok, err = "") {
    health.lastApiOk = Boolean(ok);
    health.lastApiErr = ok ? "" : String(err || "");
}

function pruneWordCache(cache, maxEntries = 2000) {
    if (!cache || typeof cache !== "object") return {};
    const entries = Object.entries(cache);
    if (entries.length <= maxEntries) return cache;
    entries.sort((a, b) => Number(a[1]?.at || 0) - Number(b[1]?.at || 0));
    return Object.fromEntries(entries.slice(-maxEntries));
}

export function saveData() {
    const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    try {
        state.wordCache = pruneWordCache(state.wordCache, 2000);
        const payload = JSON.stringify(
            {
                friends: [...state.friends],
                families: [...state.families],
                muted: [...state.muted],
                inbox: state.inbox.slice(-500),
                wallets: state.wallets,
                peakWallets: state.peakWallets,
                stats: state.stats,
                games: state.games,
                seen: state.seen,
                checkins: state.checkins,
                gameSessions: state.gameSessions,
                wordChains: state.wordChains,
                wordCache: state.wordCache,
                chatCoinMeta: state.chatCoinMeta,
                txHistory: state.txHistory.slice(-100),
            },
            null,
            2
        );

        fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
        fs.writeFileSync(tmpFile, payload, "utf8");
        fs.renameSync(tmpFile, DATA_FILE);
    } catch (err) {
        console.error("[saveData error]", err);
        try {
            if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch { }
    }
}

export function getVnDateKey(ms = Date.now()) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date(ms));
}

export function getCoins(userId) {
    const id = String(userId);
    if (typeof state.wallets[id] !== "number") state.wallets[id] = 1000;
    if (typeof state.peakWallets[id] !== "number" || state.peakWallets[id] < state.wallets[id]) {
        state.peakWallets[id] = state.wallets[id];
    }
    return state.wallets[id];
}

export function addCoins(userId, delta) {
    const id = String(userId);
    const next = Math.max(0, getCoins(id) + Number(delta || 0));
    state.wallets[id] = next;
    if (typeof state.peakWallets[id] !== "number" || next > state.peakWallets[id]) {
        state.peakWallets[id] = next;
    }
    return next;
}

export function ensureGameStats(userId) {
    const id = String(userId);
    const current = getCoins(id);
    if (!state.stats[id] || typeof state.stats[id] !== "object") {
        state.stats[id] = {};
    }
    for (const g of GAME_KEYS) {
        if (!state.stats[id][g] || typeof state.stats[id][g] !== "object") {
            state.stats[id][g] = {
                played: 0,
                wins: 0,
                losses: 0,
                draws: 0,
                streak: 0,
                bestStreak: 0,
                peakCoins: current,
                lastPlayedAt: 0,
            };
        }
    }
    return state.stats[id];
}

export function recordGameOutcome(userId, gameKey, outcome, nextCoins) {
    // outcome: "win" | "loss" | "draw"
    if (!GAME_KEYS.includes(gameKey)) return null;
    const s = ensureGameStats(userId)[gameKey];
    s.played += 1;
    s.lastPlayedAt = Date.now();

    if (outcome === "win") {
        s.wins += 1;
        s.streak += 1;
        if (s.streak > s.bestStreak) s.bestStreak = s.streak;
    } else if (outcome === "loss") {
        s.losses += 1;
        s.streak = 0;
    } else {
        s.draws += 1;
    }

    const coins = typeof nextCoins === "number" ? nextCoins : getCoins(userId);
    if (typeof s.peakCoins !== "number" || coins > s.peakCoins) {
        s.peakCoins = coins;
    }
    return s;
}

export function formatPlayerStats(userId, gameFilter = "") {
    const id = String(userId);
    const coins = getCoins(id);
    const peakAll = state.peakWallets[id] || coins;
    const s = ensureGameStats(id);
    const key = String(gameFilter || "").toLowerCase();

    if (GAME_KEYS.includes(key)) {
        const item = s[key];
        const rate = item.played ? Math.round((item.wins / item.played) * 100) : 0;
        return [
            `📊 ${GAME_LABELS[key].toUpperCase()}`,
            `• Xu hiện tại: ${coins} (Đỉnh chung: ${peakAll})`,
            `• Ván: ${item.played} | Thắng: ${item.wins} (${rate}%) | Thua: ${item.losses}${item.draws ? ` | Hòa: ${item.draws}` : ""}`,
            `• Chuỗi đúng: ${item.streak} (Cao nhất: ${item.bestStreak})`,
            `• Đỉnh xu ở game này: ${item.peakCoins}`,
        ].join("\n");
    }

    const lines = [`📊 THÀNH TÍCH · Xu: ${coins} (Đỉnh: ${peakAll})`];
    for (const g of GAME_KEYS) {
        const item = s[g];
        lines.push(
            `• ${GAME_LABELS[g]}: ${item.wins}/${item.played} thắng | chuỗi ${item.streak} (max ${item.bestStreak}) | đỉnh ${item.peakCoins}`
        );
    }
    return lines.join("\n");
}

export function rewardChatInteract(userId) {
    const id = String(userId);
    const now = Date.now();
    const today = getVnDateKey(now);
    const meta = state.chatCoinMeta[id] || { lastAt: 0, today, count: 0 };
    if (meta.today !== today) {
        meta.today = today;
        meta.count = 0;
    }
    if (now - meta.lastAt < 60_000 || meta.count >= 100) {
        return { added: 0, coins: getCoins(id) };
    }
    meta.lastAt = now;
    meta.count += 1;
    state.chatCoinMeta[id] = meta;
    const coins = addCoins(id, 2);
    return { added: 2, coins };
}

export function getRole(userId) {
    const id = String(userId || "");
    if (id === String(OWNER_ID)) return "owner";
    if (state.families.has(id)) return "family";
    if (state.friends.has(id)) return "friend";
    return "client";
}

export function touchUserSeen(chatId, userId, displayName) {
    if (!chatId || !userId) return;
    const key = `${chatId}:${userId}`;
    const now = Date.now();
    if (!state.seen[key]) {
        state.seen[key] = { firstSeenAt: now, lastSeenAt: now, name: displayName || "" };
    } else {
        state.seen[key].lastSeenAt = now;
        if (displayName) state.seen[key].name = displayName;
    }
}

export function getDisplayName(chatId, userId) {
    const seen = state.seen[`${chatId}:${userId}`];
    return seen?.name || String(userId).slice(-6);
}