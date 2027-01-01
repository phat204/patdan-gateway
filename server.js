import express from "express";
import fs from "fs";
import path from "path";

const {
    ZALO_BOT_TOKEN,
    GEMINI_API_KEY,
    OWNER_ID = "df4ed395dec1379f6ed0",
    WEBHOOK_SECRET = "",
    GEMINI_MODEL = "gemini-3.5-flash-lite",
} = process.env;

const PORT = process.env.PORT || 3000;

if (!ZALO_BOT_TOKEN || !GEMINI_API_KEY) {
    console.error("Thiếu ZALO_BOT_TOKEN hoặc GEMINI_API_KEY");
    process.exit(1);
}

const DATA_FILE = path.resolve("./data.json");

function loadData() {
    try {
        const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
        return {
            friends: new Set((raw.friends || []).map(String)),
            families: new Set((raw.families || []).map(String)),
            muted: new Set((raw.muted || []).map(String)),
            inbox: Array.isArray(raw.inbox) ? raw.inbox : [],
        };
    } catch {
        return { friends: new Set(), families: new Set(), muted: new Set(), inbox: [] };
    }
}

const state = loadData();

function saveData() {
    try {
        fs.writeFileSync(
            DATA_FILE,
            JSON.stringify(
                {
                    friends: [...state.friends],
                    families: [...state.families],
                    muted: [...state.muted],
                    inbox: state.inbox.slice(-500),
                },
                null,
                2
            )
        );
    } catch (err) {
        console.error("[saveData error]", err);
    }
}

function getRole(userId) {
    const id = String(userId || "");
    if (id === String(OWNER_ID)) return "owner";
    if (state.families.has(id)) return "family";
    if (state.friends.has(id)) return "friend";
    return "client";
}

function splitMessage(text, maxLen = 1800) {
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

async function callZaloApi(method, payload) {
    try {
        const res = await fetch(`https://bot-api.zaloplatforms.com/bot${ZALO_BOT_TOKEN}/${method}`, {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify(payload || {}),
        });
        const data = await res.json().catch(() => ({ ok: false, error_code: res.status }));
        if (!data.ok) {
            console.error(`[Zalo ${method}] err=${data.error_code} desc=${data.description || ""}`);
        }
        return data;
    } catch (err) {
        console.error(`[Zalo ${method} fetch error]`, err);
        return { ok: false, error_code: 500 };
    }
}

async function sendText(chatId, text) {
    for (const part of splitMessage(text)) {
        const r = await callZaloApi("sendMessage", { chat_id: String(chatId), text: part });
        if (!r.ok && [410, 422, 429].includes(Number(r.error_code))) break;
    }
}

async function askGemini(role, userId, prompt) {
    const model = GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                system_instruction: {
                    parts: [
                        {
                            text: "Bạn là Bot Pat Dan. Xuất plain text, không dùng **markdown**, xưng hô đúng role (owner/family/friend/client), không bịa dữ liệu hệ thống.",
                        },
                    ],
                },
                contents: [{ role: "user", parts: [{ text: `[role=${role}] [user_id=${userId}]\n${prompt}` }] }],
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            console.error(`[Gemini ${res.status}] model=${model} desc=${data?.error?.message || "unknown"}`);
            return "Bot đang bận, thử lại sau nhé.";
        }
        return data.candidates?.[0]?.content?.parts?.[0]?.text || "Bot đang bận, thử lại sau nhé.";
    } catch (err) {
        console.error("[Gemini fetch error]", err);
        return "Bot đang bận, thử lại sau nhé.";
    }
}

function isAuthorized(req) {
    if (!WEBHOOK_SECRET) return true;
    const queryKey = String(req.query?.key || "");
    const headerSecret = String(req.headers["x-bot-api-secret-token"] || "");
    return queryKey === WEBHOOK_SECRET || headerSecret === WEBHOOK_SECRET;
}

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/", (_req, res) => {
    res.json({ status: "Bot Pat Dan gateway running", model: GEMINI_MODEL });
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.post("/webhook", async (req, res) => {
    try {
        if (!isAuthorized(req)) {
            return res.status(401).send("Unauthorized");
        }

        const body = req.body || {};
        const msg = body.message || body.result?.message || body.data || body;
        const userId = String(msg?.from?.id || msg?.sender?.id || body?.sender_id || "");
        const chatId = String(msg?.chat?.id || userId || "");
        const chatType = String(msg?.chat?.chat_type || body?.chat_type || "PRIVATE").toUpperCase();
        const isPrivate = chatType === "PRIVATE";
        const rawText = String(msg?.text || msg?.caption || "").trim();

        if (!chatId || !rawText) return res.send("OK");

        const role = getRole(userId);
        const quotedText = String(msg?.reply_to_message?.text || msg?.quote?.text || "").trim();
        const quotedUid = String(
            msg?.reply_to_message?.from?.id ||
            msg?.quote?.from?.id ||
            quotedText.match(/User ID:\s*([A-Za-z0-9_-]+)/i)?.[1] ||
            ""
        ).trim();

        const cleaned = rawText.replace(/^(?:@\S+\s+){1,2}/, "").trim();

        // Lệnh riêng cho owner
        if (role === "owner") {
            const mRole = cleaned.match(/^\.(themban|xoaban|themnguoithan|xoanguoithan|mute|unmute)(?:\s+(\S+))?$/i);
            if (mRole) {
                const target = (mRole[2] || quotedUid || "").trim();
                if (!target) {
                    await sendText(chatId, "Thiếu ID. Reply tin nhắn chứa User ID hoặc gõ kèm ID.");
                    return res.send("OK");
                }
                const cmd = mRole[1].toLowerCase();
                if (cmd === "themban") state.friends.add(target);
                if (cmd === "xoaban") state.friends.delete(target);
                if (cmd === "themnguoithan") state.families.add(target);
                if (cmd === "xoanguoithan") state.families.delete(target);
                if (cmd === "mute") state.muted.add(target);
                if (cmd === "unmute") state.muted.delete(target);
                saveData();
                await sendText(chatId, `OK: ${cmd} ${target}`);
                return res.send("OK");
            }

            if (/^\.listrole$/i.test(cleaned)) {
                await sendText(
                    chatId,
                    `Friend: ${[...state.friends].join(", ") || "trống"}\nFamily: ${[...state.families].join(", ") || "trống"}\nMuted: ${[...state.muted].join(", ") || "trống"}`
                );
                return res.send("OK");
            }

            if (/^\.inbox$/i.test(cleaned)) {
                const lines = state.inbox.slice(-10).map((x) => `• ${x.userId}: ${x.text}`);
                await sendText(chatId, lines.length ? lines.join("\n") : "Inbox trống.");
                return res.send("OK");
            }
        }

        // Nhóm chat: chỉ rep khi có lệnh . hoặc có @mention / reply
        const hasMention = /@\S+/.test(rawText) || Boolean(quotedText);
        if (!isPrivate && !cleaned.startsWith(".") && !hasMention) {
            return res.send("OK");
        }

        if (/^\.bot$/i.test(cleaned)) {
            await sendText(chatId, `⚡ Bot Pat Dan (Gateway)\n• Role: ${role}\n• User ID: ${userId}`);
            return res.send("OK");
        }

        if (role !== "owner" && state.muted.has(userId)) {
            return res.send("OK");
        }

        if (role !== "owner") {
            state.inbox.push({ at: Date.now(), userId, chatId, text: rawText });
            saveData();
        }

        const prompt = quotedText ? `${cleaned || "Tóm tắt"}\n\n[Quoted]:\n${quotedText}` : cleaned;
        const reply = await askGemini(role, userId, prompt);
        await sendText(chatId, reply);
        return res.send("OK");
    } catch (err) {
        console.error("[Webhook error]", err);
        if (!res.headersSent) {
            return res.status(500).send("Internal Server Error");
        }
    }
});

app.listen(PORT, () => console.log(`Gateway running on http://localhost:${PORT}`));