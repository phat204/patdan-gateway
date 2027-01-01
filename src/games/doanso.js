import { state, saveData, getCoins, addCoins, recordGameOutcome } from "../storage.js";
import { sendText, pickChainReaction } from "../zalo.js";
import { buildReplyOptions } from "./common.js";

export async function runDoanSo(chatId, userId, parts, replyCtx = {}) {
    const key = `${chatId}:${userId}`;
    const rawArg = (parts[1] || "").toLowerCase();

    if (rawArg === "huy" || rawArg === "skip") {
        if (!state.games[key]) {
            return sendText(chatId, "Chưa có ván đoán số nào.", buildReplyOptions(replyCtx, { reaction: "shrug" }));
        }
        const target = state.games[key].target;
        delete state.games[key];
        recordGameOutcome(userId, "ds", "loss", getCoins(userId));
        saveData();
        return sendText(
            chatId,
            `🏳️ Đã hủy ván (đáp án là ${target}).`,
            buildReplyOptions(replyCtx, { reaction: "disappointed" })
        );
    }

    const guess = Number(parts[1]);
    if (!state.games[key]) {
        state.games[key] = { target: 1 + Math.floor(Math.random() * 100), tries: 0 };
        saveData();
        if (!Number.isInteger(guess)) {
            return sendText(
                chatId,
                "🔢 Bắt đầu 1-100 · .ds <số> (.ds huy để bỏ)",
                buildReplyOptions(replyCtx, { reaction: "sparkles" })
            );
        }
    }

    if (!Number.isInteger(guess) || guess < 1 || guess > 100) {
        return sendText(chatId, "Nhập số 1-100: .ds <số>", buildReplyOptions(replyCtx, { reaction: "monocle" }));
    }

    const g = state.games[key];
    g.tries += 1;

    if (guess === g.target) {
        const reward = Math.max(50, 300 - (g.tries - 1) * 30);
        delete state.games[key];
        const after = addCoins(userId, reward);
        const stat = recordGameOutcome(userId, "ds", "win", after);
        saveData();
        const reaction = g.tries === 1 ? "trophy" : pickChainReaction(stat.streak * 2);
        return sendText(
            chatId,
            `🎯 ${g.target} (${g.tries} lượt) · +${reward} (${after}) · 🔥${stat.streak}`,
            buildReplyOptions(replyCtx, { reaction })
        );
    }

    saveData();
    const hintText = guess < g.target ? `⬆️ >${guess} (#${g.tries})` : `⬇️ <${guess} (#${g.tries})`;
    return sendText(chatId, hintText, buildReplyOptions(replyCtx, { reaction: "think" }));
}