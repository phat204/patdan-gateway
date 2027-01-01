import { saveData, addCoins, recordGameOutcome } from "../storage.js";
import { sendText, playSpinCountdown, pickChainReaction } from "../zalo.js";
import { parseBet, formatDelta, buildReplyOptions } from "./common.js";

const MAP = { keo: "✌️", bua: "✊", bao: "🖐️" };
const KEYS = ["keo", "bua", "bao"];

export async function runKbb(chatId, userId, parts, replyCtx = {}) {
    const pick = (parts[1] || "").toLowerCase();
    if (!MAP[pick]) {
        return sendText(
            chatId,
            "Dùng: .kbb <keo|bua|bao> <tiền|all>",
            buildReplyOptions(replyCtx, { reaction: "think" })
        );
    }

    const check = parseBet(parts[2], userId, 100);
    if (!check.ok) {
        return sendText(chatId, check.reason, buildReplyOptions(replyCtx, { reaction: "sweat" }));
    }

    await playSpinCountdown(chatId, "✊✌️🖐️", replyCtx?.replyToMessageId || "");
    const botPick = KEYS[Math.floor(Math.random() * 3)];
    let delta = 0;
    let tag = "HÒA";
    let outcome = "draw";

    if (
        (pick === "keo" && botPick === "bao") ||
        (pick === "bua" && botPick === "keo") ||
        (pick === "bao" && botPick === "bua")
    ) {
        delta = check.bet;
        tag = "THẮNG";
        outcome = "win";
    } else if (pick !== botPick) {
        delta = -check.bet;
        tag = "THUA";
        outcome = "loss";
    }

    const after = addCoins(userId, delta);
    const stat = recordGameOutcome(userId, "kbb", outcome, after);
    saveData();

    const streakNote = outcome === "win" ? ` · 🔥${stat.streak}` : "";
    const reaction =
        outcome === "win"
            ? stat.streak >= 3
                ? pickChainReaction(stat.streak * 2)
                : "clap"
            : outcome === "draw"
                ? "shrug"
                : "sweat";

    return sendText(
        chatId,
        `${MAP[pick]} vs ${MAP[botPick]} · ${tag} ${formatDelta(delta)} (${after})${streakNote}`,
        buildReplyOptions(replyCtx, { reaction })
    );
}