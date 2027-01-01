import { GEMINI_API_KEY, GEMINI_MODEL } from "../config.js";
import { state, saveData, getCoins, addCoins, recordGameOutcome, setApiHealth } from "../storage.js";
import { sendText, pickChainReaction } from "../zalo.js";
import { buildReplyOptions } from "./common.js";

const KEYBOARD_SPAM = /^(?:qwerty|asdf|zxcv|hjkl|abc|xyz|test|lol|haha|hihi|hehe|vcl|vl|dm|đm)+$/i;
const VOWEL_RE = /[aăâeêioôơuưyáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i;
const REPEAT_CHAR_RE = /(.)\1{2,}/u;
const VALID_SYLLABLE_RE = /^[\p{L}]+$/u;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TURN_LOCK_MS = 2 * 60 * 1000;

const memoryCache = new Map();

function ensureWordCache() {
    if (!state.wordCache || typeof state.wordCache !== "object") {
        state.wordCache = {};
    }
    return state.wordCache;
}

function ensureChain(roomKey) {
    const current = state.wordChains[roomKey];
    if (!current || typeof current !== "object") {
        state.wordChains[roomKey] = {
            lastWord: "",
            used: [],
            lastUserId: "",
            lastTurnAt: 0,
            players: [],
        };
        return state.wordChains[roomKey];
    }

    current.lastWord = String(current.lastWord || "");
    current.used = Array.isArray(current.used) ? current.used : [];
    current.lastUserId = String(current.lastUserId || "");
    current.lastTurnAt = Number(current.lastTurnAt || 0);
    current.players = Array.isArray(current.players) ? current.players.map(String) : [];
    if (current.lastUserId && !current.players.includes(current.lastUserId)) {
        current.players.push(current.lastUserId);
    }
    return current;
}

function normalizeWord(s) {
    return String(s || "")
        .toLowerCase()
        .replace(/[^\p{L}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function validateSyllable(syl) {
    if (!syl || syl.length < 1 || syl.length > 7) return false;
    if (!VALID_SYLLABLE_RE.test(syl)) return false;
    if (REPEAT_CHAR_RE.test(syl)) return false;
    if (KEYBOARD_SPAM.test(syl)) return false;
    if (!VOWEL_RE.test(syl)) return false;
    return true;
}

function checkFormat2Words(word) {
    const syllables = word.split(" ").filter(Boolean);
    if (syllables.length !== 2) {
        return { ok: false, reason: "Chỉ nhận đúng 2 tiếng." };
    }
    if (KEYBOARD_SPAM.test(word.replace(/\s+/g, ""))) {
        return { ok: false, reason: "Từ có dấu hiệu gõ phím/spam." };
    }
    for (const syl of syllables) {
        if (!validateSyllable(syl)) {
            return { ok: false, reason: `Âm tiết "${syl}" không hợp lệ.` };
        }
    }
    return { ok: true, syllables };
}

function getCachedVerification(word) {
    const now = Date.now();
    const mem = memoryCache.get(word);
    if (mem && now - mem.at < CACHE_TTL_MS) {
        return { entry: mem, dirty: false };
    }

    const diskCache = ensureWordCache();
    const disk = diskCache[word];
    if (disk && typeof disk === "object" && now - Number(disk.at || 0) < CACHE_TTL_MS) {
        const entry = {
            valid: Boolean(disk.valid),
            reason: String(disk.reason || "").trim(),
            at: Number(disk.at),
        };
        memoryCache.set(word, entry);
        return { entry, dirty: false };
    }

    return { entry: null, dirty: false };
}

function setCachedVerification(word, entry) {
    memoryCache.set(word, entry);
    const diskCache = ensureWordCache();
    diskCache[word] = entry;

    const keys = Object.keys(diskCache);
    if (keys.length > 2000) {
        keys
            .sort((a, b) => Number(diskCache[a]?.at || 0) - Number(diskCache[b]?.at || 0))
            .slice(0, keys.length - 2000)
            .forEach((k) => {
                delete diskCache[k];
                memoryCache.delete(k);
            });
    }
}

async function verifyMeaningWithGemini(word) {
    const cached = getCachedVerification(word);
    if (cached.entry) {
        return { ...cached.entry, fromCache: true, cacheDirty: false };
    }

    if (!GEMINI_API_KEY) {
        return { valid: false, reason: "Thiếu GEMINI_API_KEY để xác minh.", fromCache: false, cacheDirty: false };
    }

    const model = GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

    const prompt = [
        `Kiểm tra cụm từ tiếng Việt 2 tiếng sau có phải từ/cụm từ có nghĩa chuẩn, thông dụng trong tiếng Việt hay không: "${word}".`,
        "Quy tắc nghiêm ngặt:",
        "- Chỉ trả valid: true nếu là từ ghép, từ láy hoặc cụm từ có nghĩa thật, phổ biến trong tiếng Việt.",
        "- Trả valid: false nếu là từ bịa, vô nghĩa, teencode, ghép ép hoặc không chắc chắn.",
        "- Không được tự suy diễn gượng ép.",
    ].join("\n");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0,
                    responseMimeType: "application/json",
                    responseSchema: {
                        type: "OBJECT",
                        properties: {
                            valid: { type: "BOOLEAN" },
                            reason: { type: "STRING" },
                        },
                        required: ["valid", "reason"],
                    },
                },
            }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            setApiHealth(false, `Gemini noitu ${res.status}`);
            return { valid: false, reason: "Không xác minh được từ lúc này.", fromCache: false, cacheDirty: false };
        }
        setApiHealth(true);

        const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        const parsed = JSON.parse(rawJson);
        const entry = {
            valid: Boolean(parsed?.valid),
            reason: String(parsed?.reason || "").trim(),
            at: Date.now(),
        };
        setCachedVerification(word, entry);
        return { ...entry, fromCache: false, cacheDirty: true };
    } catch {
        setApiHealth(false, "Gemini noitu timeout");
        return { valid: false, reason: "Xác minh từ quá thời gian.", fromCache: false, cacheDirty: false };
    } finally {
        clearTimeout(timer);
    }
}

export async function runNoiTu(chatId, userId, parts, replyCtx = {}) {
    const roomKey = String(chatId);
    const actorId = String(userId);
    const arg1 = (parts[1] || "").toLowerCase();

    const chain = ensureChain(roomKey);

    if (arg1 === "rs" || arg1 === "reset") {
        state.wordChains[roomKey] = {
            lastWord: "",
            used: [],
            lastUserId: "",
            lastTurnAt: 0,
            players: [],
        };
        saveData();
        return sendText(chatId, "🔄 Đã làm mới ván nối từ.", buildReplyOptions(replyCtx, { reaction: "ok" }));
    }

    if (arg1 === "status" || arg1 === "info") {
        const cachedCount = Object.keys(ensureWordCache()).length;
        const lastTag = chain.lastUserId ? chain.lastUserId.slice(-6) : "-";
        const elapsedSec = chain.lastTurnAt ? Math.max(0, Math.floor((Date.now() - chain.lastTurnAt) / 1000)) : 0;
        const lockText =
            chain.lastWord && chain.lastUserId
                ? elapsedSec >= TURN_LOCK_MS / 1000
                    ? "đã mở khóa"
                    : `còn ${Math.ceil(TURN_LOCK_MS / 1000 - elapsedSec)}s`
                : "-";
        return sendText(
            chatId,
            `🔤 Từ hiện tại: ${chain.lastWord || "-"} | Lượt cuối: ${lastTag} (${lockText}) | Chuỗi: ${chain.used.length} | Cache: ${cachedCount}`,
            buildReplyOptions(replyCtx, { reaction: "like" })
        );
    }

    const word = normalizeWord(parts.slice(1).join(" "));
    const fmt = checkFormat2Words(word);
    if (!fmt.ok) {
        return sendText(chatId, `❌ ${fmt.reason}`, buildReplyOptions(replyCtx, { reaction: "monocle" }));
    }

    const now = Date.now();
    const hasOtherPlayer = chain.players.some((id) => id !== actorId);
    const turnExpired = !chain.lastTurnAt || now - chain.lastTurnAt >= TURN_LOCK_MS;

    if (chain.lastWord && chain.lastUserId === actorId && hasOtherPlayer && !turnExpired) {
        const remainSec = Math.ceil((TURN_LOCK_MS - (now - chain.lastTurnAt)) / 1000);
        return sendText(
            chatId,
            `⏳ Đợi người khác nối tiếp lượt này nhé (tự mở sau ${remainSec}s).`,
            buildReplyOptions(replyCtx, { reaction: "eyes" })
        );
    }

    if (chain.used.includes(word)) {
        recordGameOutcome(userId, "nt", "loss", getCoins(userId));
        saveData();
        return sendText(chatId, `⚠️ Trùng "${word}" (mất chuỗi)`, buildReplyOptions(replyCtx, { reaction: "rofl" }));
    }

    if (chain.lastWord) {
        const prevLast = chain.lastWord.split(" ").pop();
        const currFirst = fmt.syllables[0];
        if (prevLast !== currFirst) {
            recordGameOutcome(userId, "nt", "loss", getCoins(userId));
            saveData();
            return sendText(
                chatId,
                `❌ Phải nối "${prevLast} ..." (mất chuỗi)`,
                buildReplyOptions(replyCtx, { reaction: "skull" })
            );
        }
    }

    const check = await verifyMeaningWithGemini(word);
    if (!check.valid) {
        if (check.cacheDirty) saveData();
        return sendText(
            chatId,
            `❌ "${word}" không hợp lệ${check.reason ? ` (${check.reason})` : ""}.`,
            buildReplyOptions(replyCtx, { reaction: "monocle" })
        );
    }

    chain.lastWord = word;
    chain.lastUserId = actorId;
    chain.lastTurnAt = Date.now();
    chain.players = [...new Set([...chain.players, actorId])].slice(-15);
    chain.used = [...chain.used.slice(-80), word];

    const chainLen = chain.used.length;
    const reward = 25;
    const after = addCoins(userId, reward);
    const stat = recordGameOutcome(userId, "nt", "win", after);
    saveData();

    const tag = check.fromCache ? "⚡" : "✅";
    const reaction = pickChainReaction(chainLen);
    return sendText(
        chatId,
        `${tag} ${word} · +${reward} (${after}) · chuỗi ${chainLen} · 🔥${stat.streak}`,
        buildReplyOptions(replyCtx, { reaction })
    );
}