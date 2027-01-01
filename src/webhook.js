import {
    ZALO_BOT_TOKEN,
    GEMINI_API_KEY,
    WEBHOOK_SECRET,
    GEMINI_MODEL,
    WEATHER_API_KEY,
    PHATNGUOI_API_URL,
    NEWS_API_URL,
    DL_API_URL,
} from "./config.js";
import {
    state,
    startedAt,
    health,
    saveData,
    getCoins,
    rewardChatInteract,
    getRole,
    touchUserSeen,
} from "./storage.js";
import {
    sendText,
    extractMessageMeta,
    pickReaction as basePickReaction,
    resolveReactionKey,
} from "./zalo.js";
import { askGemini } from "./gemini.js";
import { handleGameCommand, buildGameMenuText } from "./games/index.js";
import { setGameActive } from "./games/common.js";
import { handleWeather, handleFx, handlePlate, handleNews, handleDownloader } from "./tools.js";

// Đổi thành false nếu muốn gõ .menu / .game không cần tag bot trong nhóm
const REQUIRE_BOT_MENTION_IN_GROUP =
    String(process.env.REQUIRE_BOT_MENTION_IN_GROUP || "true").toLowerCase() === "true";

function isAuthorized(req) {
    if (!WEBHOOK_SECRET) return true;
    const queryKey = String(req.query?.key || "");
    const headerSecret = String(req.headers["x-bot-api-secret-token"] || "");
    return queryKey === WEBHOOK_SECRET || headerSecret === WEBHOOK_SECRET;
}

function canUseBot(role, isPrivate) {
    if (isPrivate) return role === "owner";
    return true;
}

function extractSenderMeta(msg, body) {
    const from = msg?.from || msg?.sender || {};
    const displayName = String(
        from?.name || from?.display_name || from?.username || body?.sender_name || ""
    ).trim();
    return { displayName };
}

function formatUptime(ms) {
    const sec = Math.floor(ms / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}h ${m}m ${s}s`;
}

function buildMenuText(role) {
    const lines = [
        "MENU BOT PAT DAN",
        "- .menu : Xem danh sách & giải thích lệnh",
        "- .bot : Model, uptime, thống kê lưu & webhook",
        "- .info : ID, vai trò, số dư xu & lần thấy gần nhất",
        "- .game / .g : Vào/thoát game (.dd, .coin, .stats, .bxh, .tx Tài Xỉu, .kbb kéo búa bao, .ds Đoán số, .nt Nối từ, .rst, .exit)",
        "- .wx <tp> : Thời tiết thành phố",
        "- .fx [USD] : Tỷ giá quy đổi VND",
        "- .plate <bs> : Tra cứu biển số / phạt nguội",
        "- .news : Tin tức mới",
        "- .dl <link> : Hỗ trợ tải media theo link",
        "- .th : Thả thính ngắn gọn",
    ];
    if (role === "owner") {
        lines.push(
            "- Owner: .status (sức khỏe hệ thống), .addfr/.delfr (bạn), .addfam/.delfam (người thân), .mute/.unmute, .roles, .ib (inbox)"
        );
    }
    return lines.join("\n");
}

function isBotMentioned(rawText, msg, body) {
    if (/@\S+/.test(rawText)) return true;
    const entities = msg?.entities || body?.entities || [];
    return Array.isArray(entities) && entities.some((e) => e?.type === "mention");
}

function getVnDay(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "numeric",
    }).formatToParts(date);
    return Number(parts.find((p) => p.type === "day")?.value || date.getDate());
}

function getCheckinReaction() {
    const day = getVnDay();
    return resolveReactionKey(`cal_${day}`);
}

function pickRichReaction(opts = {}) {
    const {
        role = "client",
        kind = "chat",
        text = "",
        win = false,
        chainLen = 0,
        isNoiTu = false,
    } = opts;
    const lower = String(text || "").toLowerCase();

    let picked = "like";

    if (kind === "checkin") {
        picked = getCheckinReaction();
    } else if (kind === "th") {
        picked = "kiss";
    } else if (kind === "game") {
        if (isNoiTu && win) {
            if (chainLen >= 25) picked = "rocket";
            else if (chainLen >= 15) picked = "hundred";
            else if (chainLen >= 10) picked = "fire";
            else if (chainLen >= 5) picked = "sparkles";
            else picked = "clap";
        } else if (win) {
            picked = chainLen >= 5 ? "fire" : "tym";
        } else if (lower.includes("hòa")) {
            picked = "shrug";
        } else if (lower.includes("trùng")) {
            picked = "rofl";
        } else if (lower.includes("mất chuỗi") || lower.includes("không hợp lệ")) {
            picked = "skull";
        } else {
            picked = "sweat";
        }
    } else if (/(rofl|vãi chưởng|cười xỉu|bể bụng)/i.test(lower)) {
        picked = "rofl";
    } else if (/(haha|hihi|hehe|lầy|mặn|cười|vui|đùa)/i.test(lower)) {
        picked = "haha";
    } else if (/(chúc mừng|win|đỉnh|siêu|bá đạo|vip|pro)/i.test(lower)) {
        picked = "fire";
    } else if (/(ok|ổn|chuẩn|đồng ý|duyệt|ngon)/i.test(lower)) {
        picked = "check";
    } else if (/(cảm ơn|thanks|xin lỗi|mong|hy vọng)/i.test(lower)) {
        picked = "pray";
    } else if (/(wow|ủa|thật à|kinh|vãi)/i.test(lower)) {
        picked = "shock";
    } else if (/(tại sao|hỏi|nghi vấn|suy nghĩ|hmm)/i.test(lower)) {
        picked = "think";
    } else if (/(buồn|chán|khóc|toang|fail|lỗi)/i.test(lower)) {
        picked = "cry";
    } else if (/(bực|tức|điên|cáu)/i.test(lower)) {
        picked = "rage";
    } else if (/(yêu|thương|nhớ)/i.test(lower)) {
        picked = role === "family" || role === "friend" || role === "owner" ? "care" : "tym";
    } else {
        const fallback = basePickReaction?.({ role, kind, text, win, chainLen });
        picked = fallback || (role === "owner" ? "salute" : "like");
    }

    return resolveReactionKey(picked);
}

function isNoiTuCommand(text) {
    return /^(?:g|game)\s+(?:nt|noitu)(?:\s|$)/i.test(text) || /^(?:nt|noitu)(?:\s|$)/i.test(text);
}

export async function handleWebhook(req, res) {
    try {
        if (!isAuthorized(req)) return res.status(401).send("Unauthorized");

        const body = req.body || {};
        const msg = body.message || body.result?.message || body.data || body;
        const userId = String(msg?.from?.id || msg?.sender?.id || body?.sender_id || "");
        const chatId = String(msg?.chat?.id || userId || "");
        const chatType = String(msg?.chat?.chat_type || body?.chat_type || "PRIVATE").toUpperCase();
        const isPrivate = chatType === "PRIVATE";
        const rawText = String(msg?.text || msg?.caption || "").trim();

        if (!chatId || !rawText) return res.send("OK");

        const role = getRole(userId);
        if (!canUseBot(role, isPrivate)) return res.send("OK");

        const senderMeta = extractSenderMeta(msg, body);
        const msgMeta = extractMessageMeta(msg, body);
        touchUserSeen(chatId, userId, senderMeta.displayName);

        const chainLen = Number(state.wordChains?.[chatId]?.used?.length || 0);
        const replyCtx = {
            replyToMessageId: msgMeta.messageId,
            mentionUserId: !isPrivate ? userId : "",
            mentionName: !isPrivate ? senderMeta.displayName : "",
            chainLen,
        };

        const quotedText = String(msg?.reply_to_message?.text || msg?.quote?.text || "").trim();
        const quotedUid = String(
            msg?.reply_to_message?.from?.id ||
            msg?.quote?.from?.id ||
            quotedText.match(/(?:User ID|ID)\s*[:=]\s*([A-Za-z0-9_-]+)/i)?.[1] ||
            ""
        ).trim();

        const cleaned = rawText
            .replace(/^@[^\s]+(?:\s+[^\s]+){0,4}?(?=\s+(?:\.|tóm\s*tắt))/i, "")
            .replace(/^@[^\s]+(?:\s+[^\s]+){0,4}(?=\s+[a-zà-ỹ0-9])/i, "")
            .trim();

        const OWNER_ONLY_CMDS = /^\.(?:addfr|delfr|addfam|delfam|mute|unmute|roles|ib|status)(?:\s|$)/i;
        if (OWNER_ONLY_CMDS.test(cleaned) && role !== "owner") {
            await sendText(
                chatId,
                role === "family" || role === "friend"
                    ? "Tính năng này để phần sếp thôi, đừng bấm bậy."
                    : "Lệnh này chỉ dành cho quản trị viên.",
                { ...replyCtx, reaction: "haha" }
            );
            return res.send("OK");
        }

        if (role === "owner") {
            const mRole = cleaned.match(/^\.(addfr|delfr|addfam|delfam|mute|unmute)(?:\s+(\S+))?$/i);
            if (mRole) {
                const target = (mRole[2] || quotedUid || "").trim();
                if (!target) {
                    await sendText(chatId, "Thiếu ID. Reply tin nhắn chứa User ID hoặc gõ kèm ID.", {
                        ...replyCtx,
                        reaction: "wow",
                    });
                    return res.send("OK");
                }
                const cmd = mRole[1].toLowerCase();
                if (cmd === "addfr") state.friends.add(target);
                if (cmd === "delfr") state.friends.delete(target);
                if (cmd === "addfam") state.families.add(target);
                if (cmd === "delfam") state.families.delete(target);
                if (cmd === "mute") state.muted.add(target);
                if (cmd === "unmute") state.muted.delete(target);
                saveData();
                await sendText(chatId, `OK: ${cmd} ${target}`, { ...replyCtx, reaction: "ok" });
                return res.send("OK");
            }
            if (/^\.roles$/i.test(cleaned)) {
                await sendText(
                    chatId,
                    `fr: ${[...state.friends].join(", ") || "-"}\nfam: ${[...state.families].join(", ") || "-"}\nmute: ${[...state.muted].join(", ") || "-"}`,
                    { ...replyCtx, reaction: "like" }
                );
                return res.send("OK");
            }
            if (/^\.ib$/i.test(cleaned)) {
                const lines = state.inbox.slice(-10).map((x) => `• ${x.userId}: ${x.text}`);
                await sendText(chatId, lines.length ? lines.join("\n") : "IB trống.", {
                    ...replyCtx,
                    reaction: "like",
                });
                return res.send("OK");
            }
            if (/^\.status$/i.test(cleaned)) {
                const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
                const stateLabel = health.lastApiOk && GEMINI_API_KEY && ZALO_BOT_TOKEN ? "HEALTHY" : "DEGRADED";
                await sendText(
                    chatId,
                    [
                        `STATUS: ${stateLabel}${health.lastApiErr ? ` (${health.lastApiErr})` : ""}`,
                        `- RAM: ${memMb} MB`,
                        `- env: ZALO=${ZALO_BOT_TOKEN ? "OK" : "MISSING"}, GEMINI=${GEMINI_API_KEY ? "OK" : "MISSING"}, WX=${WEATHER_API_KEY ? "OK" : "OFF"}`,
                        `- hooks: ${PHATNGUOI_API_URL ? "OK" : "OFF"}/${NEWS_API_URL ? "OK" : "OFF"}/${DL_API_URL ? "OK" : "OFF"}`,
                    ].join("\n"),
                    { ...replyCtx, reaction: stateLabel === "HEALTHY" ? "ok" : "wow" }
                );
                return res.send("OK");
            }
        }

        const hasMention = isBotMentioned(rawText, msg, body);
        const hasQuote = Boolean(quotedText);
        if (!isPrivate) {
            if (REQUIRE_BOT_MENTION_IN_GROUP) {
                if (!hasMention && !hasQuote) return res.send("OK");
            } else if (!cleaned.startsWith(".") && !hasMention && !hasQuote) {
                return res.send("OK");
            }
        }
        if (role !== "owner" && state.muted.has(userId)) return res.send("OK");

        if (/^\.menu$/i.test(cleaned)) {
            await sendText(chatId, buildMenuText(role), { ...replyCtx, reaction: "like" });
            return res.send("OK");
        }
        if (/^\.bot$/i.test(cleaned)) {
            await sendText(
                chatId,
                [
                    "BOT PAT DAN",
                    `- Model: ${GEMINI_MODEL}`,
                    `- Uptime: ${formatUptime(Date.now() - startedAt)}`,
                    `- Lưu: ${state.friends.size} fr, ${state.families.size} fam, ${state.muted.size} mute, ${state.inbox.length} ib`,
                    `- Webhook: /webhook (${WEBHOOK_SECRET ? "secret ON" : "secret OFF"})`,
                ].join("\n"),
                { ...replyCtx, reaction: "like" }
            );
            return res.send("OK");
        }
        if (/^\.info$/i.test(cleaned)) {
            const seen = state.seen[`${chatId}:${userId}`];
            const lines = ["INFO USER", `- User ID: ${userId}`, `- Role: ${role}`, `- Xu: ${getCoins(userId)}`];
            if (senderMeta.displayName || seen?.name) lines.push(`- Tên: ${senderMeta.displayName || seen.name}`);
            if (seen?.firstSeenAt) lines.push(`- Lần đầu thấy: ${new Date(seen.firstSeenAt).toLocaleString("vi-VN")}`);
            if (seen?.lastSeenAt) lines.push(`- Lần cuối nhắn: ${new Date(seen.lastSeenAt).toLocaleString("vi-VN")}`);
            lines.push("- Không có SĐT, ngày tạo Zalo, giờ vào nhóm thật.");
            await sendText(chatId, lines.join("\n"), { ...replyCtx, reaction: "like" });
            return res.send("OK");
        }

        const normalizedCmd = cleaned.replace(/\s+/g, " ").trim();
        const mGame = normalizedCmd.match(/^\.(?:g|game)(?:\s+(on|off|stop|exit|start|[\s\S]+))?$/i);
        if (mGame) {
            const arg = (mGame[1] || "").trim();
            if (/^(off|stop|exit)$/i.test(arg)) {
                setGameActive(chatId, userId, false);
                saveData();
                await sendText(chatId, "🛑 Đã thoát chế độ game.", { ...replyCtx, reaction: "wave" });
                return res.send("OK");
            }
            if (!arg || /^(on|start)$/i.test(arg)) {
                setGameActive(chatId, userId, true);
                saveData();
                await sendText(chatId, buildGameMenuText(getCoins(userId)), { ...replyCtx, reaction: "clap" });
                return res.send("OK");
            }
            const gameReaction = pickRichReaction({
                role,
                kind: "game",
                text: arg,
                win: true,
                chainLen,
                isNoiTu: isNoiTuCommand(arg),
            });
            await handleGameCommand(chatId, userId, arg, { ...replyCtx, reaction: gameReaction });
            return res.send("OK");
        }

        const gameDirect = cleaned.match(
            /^\.(dd|diemdanh|coin|bxh|stats|tt|rst|reset|tx|kbb|ds|doanso|nt|noitu|exit)(?:\s+([\s\S]+))?$/i
        );
        if (gameDirect) {
            const cmd = gameDirect[1].toLowerCase();
            const rest = (gameDirect[2] || "").trim();
            const fullArg = rest ? `${cmd} ${rest}` : cmd;
            const isCheckin = cmd === "dd" || cmd === "diemdanh";
            const gameReaction = isCheckin
                ? pickRichReaction({ role, kind: "checkin" })
                : pickRichReaction({
                    role,
                    kind: "game",
                    text: fullArg,
                    win: true,
                    chainLen,
                    isNoiTu: cmd === "nt" || cmd === "noitu",
                });
            await handleGameCommand(chatId, userId, fullArg, { ...replyCtx, reaction: gameReaction });
            return res.send("OK");
        }

        const mWx = cleaned.match(/^\.wx(?:\s+(.+))?$/i);
        if (mWx) {
            await handleWeather(chatId, mWx[1] || "Ha Noi", { ...replyCtx, reaction: "like" });
            return res.send("OK");
        }
        const mFx = cleaned.match(/^\.fx(?:\s+(\S+))?$/i);
        if (mFx) {
            await handleFx(chatId, mFx[1] || "USD", { ...replyCtx, reaction: "like" });
            return res.send("OK");
        }
        const mPlate = cleaned.match(/^\.plate(?:\s+(.+))?$/i);
        if (mPlate) {
            await handlePlate(chatId, mPlate[1] || "", { ...replyCtx, reaction: "wow" });
            return res.send("OK");
        }
        if (/^\.news$/i.test(cleaned)) {
            await handleNews(chatId, { ...replyCtx, reaction: "like" });
            return res.send("OK");
        }
        const mDl = cleaned.match(/^\.dl(?:\s+(\S+))?$/i);
        if (mDl) {
            await handleDownloader(chatId, mDl[1] || "", { ...replyCtx, reaction: "ok" });
            return res.send("OK");
        }
        if (/^\.th$/i.test(cleaned)) {
            const reply = await askGemini(role, userId, isPrivate, "Viết 1 câu thả thính ngắn gọn, tự nhiên, có dấu.");
            await sendText(chatId, reply, { ...replyCtx, reaction: pickRichReaction({ role, kind: "th" }) });
            return res.send("OK");
        }

        if (role !== "owner") state.inbox.push({ at: Date.now(), userId, chatId, text: rawText });
        const chatReward = rewardChatInteract(userId);
        saveData();

        const isSummaryReq = /tóm\s*tắt|summary|tl;dr/i.test(cleaned);
        const prompt = quotedText
            ? `${isSummaryReq ? "Hãy tóm tắt đoạn trích sau ngắn gọn, rõ ý" : cleaned || "Tóm tắt"}\n\n[Quoted]:\n${quotedText}`
            : cleaned;
        const extraRule = quotedText && isSummaryReq ? "Tóm tắt ngắn gọn, ý chính, tiếng Việt có dấu." : "";
        const reply = await askGemini(role, userId, isPrivate, prompt, extraRule);
        const suffix = chatReward.added > 0 ? `\n\n💬 +${chatReward.added} (${chatReward.coins})` : "";
        const reaction = pickRichReaction({ role, kind: "chat", text: `${cleaned} ${reply}` });
        await sendText(chatId, `${reply}${suffix}`, { ...replyCtx, reaction });
        return res.send("OK");
    } catch (err) {
        console.error("[Webhook error]", err);
        if (!res.headersSent) return res.status(500).send("Internal Server Error");
    }
}