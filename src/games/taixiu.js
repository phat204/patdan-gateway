import { state, saveData, addCoins, recordGameOutcome } from "../storage.js";
import { sendText, playSpinCountdown, pickChainReaction } from "../zalo.js";
import { parseBet, formatDelta, buildReplyOptions } from "./common.js";

export async function runTaiXiu(chatId, userId, parts, replyCtx = {}) {
    const pick = (parts[1] || "").toLowerCase();

    if (pick === "ls" || pick === "history") {
        const recent = state.txHistory
            .filter((x) => x.chatId === String(chatId))
            .slice(-8)
            .map((x) => `${x.dice.join("-")} (${x.sum} ${x.result.toUpperCase()})`);
        return sendText(
            chatId,
            recent.length ? `🎲 Lịch sử TX:\n${recent.join(" | ")}` : "Chưa có lịch sử TX.",
            buildReplyOptions(replyCtx, { reaction: "like" })
        );
    }

    if (!["tai", "xiu"].includes(pick)) {
        return sendText(
            chatId,
            "Dùng: .tx <tai|xiu> <tiền|all> | .tx ls",
            buildReplyOptions(replyCtx, { reaction: "think" })
        );
    }

    const check = parseBet(parts[2], userId, 100);
    if (!check.ok) {
        return sendText(chatId, check.reason, buildReplyOptions(replyCtx, { reaction: "sweat" }));
    }

    await playSpinCountdown(chatId, "🎲", replyCtx?.replyToMessageId || "");
    const dice = [1, 2, 3].map(() => 1 + Math.floor(Math.random() * 6));
    const sum = dice[0] + dice[1] + dice[2];
    const isTriple = dice[0] === dice[1] && dice[1] === dice[2];
    const result = isTriple ? "bao" : sum >= 11 ? "tai" : "xiu";
    const win = result === pick;
    const delta = win ? check.bet : -check.bet;
    const after = addCoins(userId, delta);
    const stat = recordGameOutcome(userId, "tx", win ? "win" : "loss", after);

    state.txHistory.push({
        at: Date.now(),
        chatId: String(chatId),
        userId: String(userId),
        dice,
        sum,
        result,
        pick,
        bet: check.bet,
        delta,
    });
    saveData();

    const streakNote = win ? ` · 🔥${stat.streak}` : "";
    const reaction = win
        ? stat.streak >= 3
            ? pickChainReaction(stat.streak * 2)
            : "fire"
        : isTriple
            ? "shock"
            : "skull";

    return sendText(
        chatId,
        `🎲 ${dice.join("-")} (${sum} ${result.toUpperCase()}) · ${formatDelta(delta)} (${after})${streakNote}`,
        buildReplyOptions(replyCtx, { reaction })
    );
}