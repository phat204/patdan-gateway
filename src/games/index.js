import {
    state,
    saveData,
    getCoins,
    addCoins,
    getVnDateKey,
    formatPlayerStats,
    getDisplayName,
} from "../storage.js";
import { sendText } from "../zalo.js";
import { isGameActive, setGameActive, buildReplyOptions } from "./common.js";
import { runTaiXiu } from "./taixiu.js";
import { runKbb } from "./kbb.js";
import { runDoanSo } from "./doanso.js";
import { runNoiTu } from "./noitu.js";

const ALWAYS_ALLOWED = new Set(["dd", "diemdanh", "coin", "bxh", "stats", "tt"]);

const CALENDAR_DAY_BADGES = {
    1: "1️⃣",
    2: "2️⃣",
    3: "3️⃣",
    4: "4️⃣",
    5: "5️⃣",
    6: "6️⃣",
    7: "7️⃣",
    8: "8️⃣",
    9: "9️⃣",
    10: "🔟",
};

function getCheckinCalendarMeta(todayKey) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "numeric",
        month: "numeric",
    }).formatToParts(new Date());

    const dayFromKey = Number(String(todayKey || "").match(/(\d{1,2})$/)?.[1] || 0);
    const day = dayFromKey || Number(parts.find((p) => p.type === "day")?.value || 1);
    const month = Number(parts.find((p) => p.type === "month")?.value || 1);
    const dayBadge = CALENDAR_DAY_BADGES[day] || `[${day}]`;

    return {
        label: `📅 ${dayBadge} (${day}/${month})`,
        reaction: day === 1 ? "confetti" : day >= 25 ? "party" : "clap",
    };
}

export function buildGameMenuText(coins) {
    return [
        `🎮 Đã vào game (${coins} xu)`,
        "• .dd | .coin | .stats [tx|kbb|ds|nt] | .bxh [tx|kbb|ds|nt] | .rst",
        "• .tx <tai|xiu> <tiền|all> | .tx ls",
        "• .kbb <keo|bua|bao> <tiền|all>",
        "• .ds <1-100> | .ds huy",
        "• .nt <2+ từ> | .nt rs",
        "• .exit (thoát game)",
    ].join("\n");
}

function formatLeaderboard(chatId, gameKey) {
    const names = { tx: "Tài Xỉu", kbb: "Kéo Búa Bao", ds: "Đoán số", nt: "Nối từ" };
    if (names[gameKey]) {
        const rows = Object.entries(state.stats)
            .map(([uid, s]) => ({
                uid,
                bestStreak: s?.[gameKey]?.bestStreak || 0,
                wins: s?.[gameKey]?.wins || 0,
            }))
            .filter((r) => r.bestStreak > 0 || r.wins > 0)
            .sort((a, b) => b.bestStreak - a.bestStreak || b.wins - a.wins)
            .slice(0, 5)
            .map((r, i) => `${i + 1}. ${getDisplayName(chatId, r.uid)}: max ${r.bestStreak} (${r.wins} thắng)`);
        return rows.length ? `🏆 TOP ${names[gameKey].toUpperCase()}\n${rows.join("\n")}` : `Chưa có BXH ${names[gameKey]}.`;
    }

    const top = Object.entries(state.wallets)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([uid, val], i) => `${i + 1}. ${getDisplayName(chatId, uid)}: ${val} xu`);
    return top.length ? `🏆 TOP XU\n${top.join("\n")}` : "Chưa có BXH.";
}

export async function handleGameCommand(chatId, userId, argsText, replyCtx = {}) {
    const parts = argsText.trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || "").toLowerCase();
    const coins = getCoins(userId);

    if (!sub) {
        setGameActive(chatId, userId, true);
        saveData();
        return sendText(chatId, buildGameMenuText(coins), buildReplyOptions(replyCtx, { reaction: "clap" }));
    }

    if (sub === "exit" || sub === "off" || sub === "stop") {
        setGameActive(chatId, userId, false);
        saveData();
        return sendText(chatId, "🛑 Đã thoát chế độ game.", buildReplyOptions(replyCtx, { reaction: "wave" }));
    }

    if (sub === "coin") {
        return sendText(chatId, `💰 ${coins} xu`, buildReplyOptions(replyCtx, { reaction: "money" }));
    }

    if (sub === "stats" || sub === "tt") {
        return sendText(chatId, formatPlayerStats(userId, parts[1] || ""), buildReplyOptions(replyCtx, { reaction: "medal" }));
    }

    if (sub === "bxh") {
        return sendText(chatId, formatLeaderboard(chatId, (parts[1] || "").toLowerCase()), buildReplyOptions(replyCtx, { reaction: "trophy" }));
    }

    if (sub === "dd" || sub === "diemdanh") {
        const today = getVnDateKey();
        const id = String(userId);
        const cal = getCheckinCalendarMeta(today);
        if (state.checkins[id] === today) {
            return sendText(chatId, `${cal.label} Đã điểm danh · ${coins} xu`, buildReplyOptions(replyCtx, { reaction: "ok" }));
        }
        state.checkins[id] = today;
        const after = addCoins(userId, 200);
        saveData();
        return sendText(chatId, `${cal.label} +200 (${after} xu)`, buildReplyOptions(replyCtx, { reaction: cal.reaction }));
    }

    if (!ALWAYS_ALLOWED.has(sub) && !isGameActive(chatId, userId)) {
        return sendText(chatId, "Gõ .game để vào game trước.", buildReplyOptions(replyCtx, { reaction: "think" }));
    }

    if (sub === "rst" || sub === "reset") {
        if (coins >= 100) {
            return sendText(chatId, `Còn ${coins} xu`, buildReplyOptions(replyCtx, { reaction: "smirk" }));
        }
        state.wallets[String(userId)] = 1000;
        saveData();
        return sendText(chatId, "🔄 +1000 (1000 xu)", buildReplyOptions(replyCtx, { reaction: "rocket" }));
    }

    if (sub === "tx") return runTaiXiu(chatId, userId, parts, replyCtx);
    if (sub === "kbb") return runKbb(chatId, userId, parts, replyCtx);
    if (sub === "ds" || sub === "doanso") return runDoanSo(chatId, userId, parts, replyCtx);
    if (sub === "nt" || sub === "noitu") return runNoiTu(chatId, userId, parts, replyCtx);

    return sendText(chatId, "Sai cú pháp game. Gõ .game để xem.", buildReplyOptions(replyCtx, { reaction: "monocle" }));
}