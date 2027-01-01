import { ZALO_BOT_TOKEN, ZALO_REACTION_ENABLED, ZALO_REACTION_METHOD } from "./config.js";
import { setApiHealth } from "./storage.js";

const ZALO_DRY_RUN = String(process.env.ZALO_DRY_RUN || "").toLowerCase() === "true";
const ZALO_MENTION_MODE = String(process.env.ZALO_MENTION_MODE || "off").trim().toLowerCase();

export const REACTION_MAP = {
    // Cảm xúc cơ bản & tương tác
    like: { code: "like", icon: "👍" },
    dislike: { code: "dislike", icon: "👎" },
    tym: { code: "love", icon: "❤️" },
    love: { code: "love", icon: "❤️" },
    heart_pink: { code: "heart_pink", icon: "🩷" },
    heart_orange: { code: "heart_orange", icon: "🧡" },
    heart_yellow: { code: "heart_yellow", icon: "💛" },
    heart_green: { code: "heart_green", icon: "💚" },
    heart_blue: { code: "heart_blue", icon: "💙" },
    heart_purple: { code: "heart_purple", icon: "💜" },
    heart_black: { code: "heart_black", icon: "🖤" },
    broken_heart: { code: "broken_heart", icon: "💔" },
    kiss: { code: "kiss", icon: "😘" },
    care: { code: "care", icon: "🥰" },

    // Cười / lầy / trêu đùa
    haha: { code: "haha", icon: "😂" },
    rofl: { code: "rofl", icon: "🤣" },
    smile: { code: "smile", icon: "😊" },
    grin: { code: "grin", icon: "😁" },
    wink: { code: "wink", icon: "😉" },
    smirk: { code: "smirk", icon: "😏" },
    tongue: { code: "tongue", icon: "😜" },
    zany: { code: "zany", icon: "🤪" },
    shrug: { code: "shrug", icon: "🤷" },

    // Bất ngờ / ngơ / suy nghĩ
    wow: { code: "wow", icon: "😮" },
    gasp: { code: "gasp", icon: "😯" },
    shock: { code: "shock", icon: "😲" },
    think: { code: "think", icon: "🤔" },
    monocle: { code: "monocle", icon: "🧐" },
    eyeroll: { code: "eyeroll", icon: "🙄" },
    zip: { code: "zip", icon: "🤐" },
    nerd: { code: "nerd", icon: "🤓" },

    // Buồn / mệt / giận / ngại
    sad: { code: "sad", icon: "😢" },
    cry: { code: "cry", icon: "😭" },
    disappointed: { code: "disappointed", icon: "😞" },
    sweat: { code: "sweat", icon: "😅" },
    phew: { code: "phew", icon: "😅" },
    tired: { code: "tired", icon: "😫" },
    sleepy: { code: "sleepy", icon: "😴" },
    shy: { code: "shy", icon: "😳" },
    angry: { code: "angry", icon: "😡" },
    rage: { code: "rage", icon: "🤬" },
    skull: { code: "skull", icon: "💀" },

    // Khen / ăn mừng / flex / năng lượng
    fire: { code: "fire", icon: "🔥" },
    clap: { code: "clap", icon: "👏" },
    ok: { code: "ok", icon: "👌" },
    pray: { code: "pray", icon: "🙏" },
    party: { code: "party", icon: "🎉" },
    confetti: { code: "confetti", icon: "🎊" },
    trophy: { code: "trophy", icon: "🏆" },
    medal: { code: "medal", icon: "🏅" },
    crown: { code: "crown", icon: "👑" },
    rocket: { code: "rocket", icon: "🚀" },
    hundred: { code: "hundred", icon: "💯" },
    muscle: { code: "muscle", icon: "💪" },
    salute: { code: "salute", icon: "🫡" },
    sparkles: { code: "sparkles", icon: "✨" },
    star: { code: "star", icon: "⭐" },
    gem: { code: "gem", icon: "💎" },
    money: { code: "money", icon: "💰" },
    eyes: { code: "eyes", icon: "👀" },
    wave: { code: "wave", icon: "👋" },
    check: { code: "check", icon: "✅" },
    cross: { code: "cross", icon: "❌" },
};

const REACTION_ALIASES = {
    heart: "love",
    tim: "tym",
    cuoi: "haha",
    khoc: "cry",
    gian: "angry",
    chay: "fire",
    vo_tay: "clap",
    dinh: "crown",
    xin: "gem",
    xu: "money",
    bxh: "trophy",
};

const REACTION_DEDUPE_TTL_MS = 10_000;
const recentReactions = new Map();

function resolveCalendarReactionKey(dayRaw) {
    const day = Number(dayRaw);
    if (!Number.isInteger(day) || day < 1 || day > 31) return "confetti";
    if (day === 1) return "confetti";
    if (day >= 25) return "party";
    return "clap";
}

export function resolveReactionKey(key = "like") {
    const raw = String(key || "like").trim().toLowerCase();
    if (!raw) return "like";

    const calMatch = raw.match(/^(?:cal|calendar|day)[_-]?([1-9]|[12][0-9]|3[01])$/);
    if (calMatch) {
        return resolveCalendarReactionKey(calMatch[1]);
    }

    if (REACTION_MAP[raw]) return raw;

    const aliased = REACTION_ALIASES[raw];
    if (aliased && REACTION_MAP[aliased]) return aliased;

    return "like";
}

export function pickChainReaction(chainLen = 0) {
    const n = Number(chainLen || 0);
    if (n >= 50) return "crown";
    if (n >= 35) return "trophy";
    if (n >= 25) return "rocket";
    if (n >= 20) return "party";
    if (n >= 15) return "hundred";
    if (n >= 10) return "fire";
    if (n >= 6) return "sparkles";
    if (n >= 3) return "tym";
    return "clap";
}

export function splitMessage(text, maxLen = 1800) {
    const s = String(text || "");
    if (s.length <= maxLen) return [s];
    const parts = [];
    let i = 0;
    while (i < s.length) {
        let cut = s.lastIndexOf("\n", i + maxLen);
        if (cut <= i) cut = i + maxLen;
        parts.push(s.slice(i, cut).trim());
        i = cut;
    }
    return parts.filter(Boolean);
}

export function extractMessageMeta(msg, body = {}) {
    const from = msg?.from || msg?.sender || {};
    const messageId = String(
        msg?.message_id ||
        msg?.msg_id ||
        msg?.messageId ||
        msg?.id ||
        body?.message_id ||
        ""
    ).trim();
    const displayName = String(
        from?.name || from?.display_name || from?.username || body?.sender_name || ""
    ).trim();
    return { messageId, displayName };
}

export function pickReaction({ role = "client", kind = "chat", text = "", win = false, chainLen = 0 } = {}) {
    const lower = String(text || "").toLowerCase();

    if (kind === "game") {
        if (win) return pickChainReaction(chainLen);
        if (lower.includes("hòa")) return "shrug";
        if (lower.includes("trùng")) return "rofl";
        if (lower.includes("mất chuỗi")) return "skull";
        if (lower.includes("không hợp lệ")) return "monocle";
        return "sweat";
    }

    if (kind === "checkin") {
        const vnDay = Number(
            new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", day: "numeric" }).format(new Date())
        );
        return resolveCalendarReactionKey(vnDay);
    }
    if (kind === "th") return "kiss";
    if (/(rofl|vãi chưởng|cười xỉu|bể bụng)/i.test(lower)) return "rofl";
    if (/(haha|hihi|hehe|lầy|mặn|cười|vui|đùa)/i.test(lower)) return "haha";
    if (/(chúc mừng|win|đỉnh|siêu|bá đạo|vip|pro)/i.test(lower)) return "fire";
    if (/(ok|ổn|chuẩn|đồng ý|duyệt|ngon)/i.test(lower)) return "check";
    if (/(cảm ơn|thanks|xin lỗi|mong|hy vọng)/i.test(lower)) return "pray";
    if (/(wow|ủa|thật à|kinh|vãi)/i.test(lower)) return "shock";
    if (/(tại sao|hỏi|nghi vấn|suy nghĩ|hmm)/i.test(lower)) return "think";
    if (/(buồn|chán|khóc|toang|fail|lỗi)/i.test(lower)) return "cry";
    if (/(bực|tức|điên|cáu)/i.test(lower)) return "rage";
    if (/(yêu|thương|nhớ)/i.test(lower)) {
        return role === "family" || role === "friend" || role === "owner" ? "care" : "tym";
    }
    return role === "owner" ? "salute" : "like";
}

function shouldSkipDuplicateReaction(chatId, messageId, reactionCode) {
    const now = Date.now();
    const dedupeKey = `${chatId}:${messageId}:${reactionCode}`;
    const prevAt = recentReactions.get(dedupeKey) || 0;
    if (now - prevAt < REACTION_DEDUPE_TTL_MS) return true;

    recentReactions.set(dedupeKey, now);
    if (recentReactions.size > 500) {
        for (const [k, ts] of recentReactions.entries()) {
            if (now - ts >= REACTION_DEDUPE_TTL_MS) recentReactions.delete(k);
        }
    }
    return false;
}

function buildMentionFields({ mentionUserId, mentionName, text }) {
    if (!mentionUserId || !mentionName || ZALO_MENTION_MODE === "off") return {};
    const tag = `@${mentionName}`;
    const offset = text.indexOf(tag);
    if (offset < 0) return {};

    if (ZALO_MENTION_MODE === "entities") {
        return {
            entities: [
                {
                    type: "mention",
                    offset,
                    length: tag.length,
                    user_id: String(mentionUserId),
                },
            ],
        };
    }

    if (ZALO_MENTION_MODE === "mentions") {
        return {
            mentions: [
                {
                    id: String(mentionUserId),
                    user_id: String(mentionUserId),
                    name: String(mentionName),
                    offset,
                    length: tag.length,
                },
            ],
        };
    }

    return {};
}

export async function callZaloApi(method, payload, { trackHealth = true } = {}) {
    if (ZALO_DRY_RUN) {
        console.log(`[Zalo DRY_RUN ${method}]`, JSON.stringify(payload || {}));
        return { ok: true, dry_run: true };
    }

    try {
        const res = await fetch(`https://bot-api.zaloplatforms.com/bot${ZALO_BOT_TOKEN}/${method}`, {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify(payload || {}),
        });
        const data = await res.json().catch(() => ({ ok: false, error_code: res.status }));
        if (!data.ok) {
            if (trackHealth) {
                setApiHealth(false, `Zalo ${method} ${data.error_code}`);
            }
            console.error(`[Zalo ${method}] err=${data.error_code} desc=${data.description || ""}`);
        } else if (trackHealth) {
            setApiHealth(true);
        }
        return data;
    } catch (err) {
        if (trackHealth) {
            setApiHealth(false, `Zalo ${method} fetch`);
        }
        console.error(`[Zalo ${method} fetch error]`, err);
        return { ok: false, error_code: 500 };
    }
}

export async function sendReaction(chatId, messageId, reactionKey = "like") {
    if (String(ZALO_REACTION_ENABLED).toLowerCase() === "false") return { ok: false, skipped: true };
    if (!chatId || !messageId) return { ok: false, skipped: true };

    const resolvedKey = resolveReactionKey(reactionKey);
    const meta = REACTION_MAP[resolvedKey] || REACTION_MAP.like;
    const chatStr = String(chatId);
    const msgStr = String(messageId);

    if (shouldSkipDuplicateReaction(chatStr, msgStr, meta.code)) {
        return { ok: true, deduped: true };
    }

    const method = (ZALO_REACTION_METHOD || "sendReaction").trim();

    return callZaloApi(
        method,
        {
            chat_id: chatStr,
            message_id: msgStr,
            reaction: meta.code,
            type: meta.code,
        },
        { trackHealth: false }
    );
}

export async function sendText(chatId, text, options = {}) {
    const {
        replyToMessageId = "",
        reaction = "",
        mentionUserId = "",
        mentionName = "",
    } = options;

    if (reaction && replyToMessageId) {
        await sendReaction(chatId, replyToMessageId, reaction);
    }

    const parts = splitMessage(text);
    for (let idx = 0; idx < parts.length; idx += 1) {
        let part = parts[idx];
        if (idx === 0 && mentionUserId && mentionName && !part.startsWith(`@${mentionName}`)) {
            part = `@${mentionName} ${part}`;
        }

        const payload = {
            chat_id: String(chatId),
            text: part,
        };
        if (replyToMessageId) {
            const msgId = String(replyToMessageId);
            payload.reply_to_message_id = msgId;
            payload.quote_message_id = msgId;
        }
        if (idx === 0) {
            Object.assign(payload, buildMentionFields({ mentionUserId, mentionName, text: part }));
        }

        let r = await callZaloApi("sendMessage", payload);
        if (!r.ok && [400, 422].includes(Number(r.error_code)) && (payload.entities || payload.mentions)) {
            const fallbackPayload = { ...payload };
            delete fallbackPayload.entities;
            delete fallbackPayload.mentions;
            r = await callZaloApi("sendMessage", fallbackPayload);
        }
        if (!r.ok && [410, 422, 429].includes(Number(r.error_code))) break;
    }
}

export async function playSpinCountdown(chatId, label = "🎲", replyToMessageId = "") {
    await sendText(chatId, `${label} Quay... 3️⃣ 2️⃣ 1️⃣`, { replyToMessageId });
}