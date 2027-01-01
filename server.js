import express from "express";
import fs from "fs";
import path from "path";

const {
    ZALO_BOT_TOKEN,
    GEMINI_API_KEY,
    OWNER_ID = "df4ed395dec1379f6ed0",
    WEBHOOK_SECRET = "",
    GEMINI_MODEL = "gemini-3.5-flash-lite",
    WEATHER_API_KEY = "",
    FX_API_URL = "https://open.er-api.com/v6/latest/USD",
    PHATNGUOI_API_URL = "",
    NEWS_API_URL = "",
    DL_API_URL = "",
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
            wallets: raw.wallets && typeof raw.wallets === "object" ? raw.wallets : {},
            games: raw.games && typeof raw.games === "object" ? raw.games : {},
        };
    } catch {
        return {
            friends: new Set(),
            families: new Set(),
            muted: new Set(),
            inbox: [],
            wallets: {},
            games: {},
        };
    }
}

const state = loadData();
const startedAt = Date.now();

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
                    wallets: state.wallets,
                    games: state.games,
                },
                null,
                2
            )
        );
    } catch (err) {
        console.error("[saveData error]", err);
    }
}

function getCoins(userId) {
    const id = String(userId);
    if (typeof state.wallets[id] !== "number") state.wallets[id] = 1000;
    return state.wallets[id];
}

function addCoins(userId, delta) {
    const next = Math.max(0, getCoins(userId) + Number(delta || 0));
    state.wallets[String(userId)] = next;
    return next;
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

async function askGemini(role, userId, prompt, extraRule = "") {
    const model = GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const systemText = [
        "Bạn là Bot Pat Dan.",
        "Luôn viết tiếng Việt có dấu chuẩn, tự nhiên, plain text, không dùng **markdown**.",
        "Xưng hô đúng vai trò (owner/family/friend/client), không tự bịa trạng thái hệ thống hoặc danh sách lệnh không có thật.",
        extraRule,
    ]
        .filter(Boolean)
        .join(" ");

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                system_instruction: { parts: [{ text: systemText }] },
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

function formatUptime(ms) {
    const sec = Math.floor(ms / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}h ${m}m ${s}s`;
}

function buildMenuText() {
    return [
        "MENU BOT PAT DAN",
        "- .menu : Xem danh sách lệnh",
        "- .bot / .info / .status : Thông tin & trạng thái thật",
        "- .game : Chơi game (tx, kbb, doanso, coin, reset)",
        "- .thoitiet <thành phố> : Thời tiết",
        "- .tygia [USD|EUR|JPY...] : Tỷ giá",
        "- .phatnguoi <biển số> : Tra phạt nguội (cần API)",
        "- .news : Tin tức (cần API)",
        "- .dl <link> : Tải video (cần API)",
        "- .thathinh : Thả thính AI",
        "- .chat <nội dung> : Hỏi Gemini trực tiếp",
        "- Owner: .themban .xoaban .themnguoithan .xoanguoithan .mute .unmute .listrole .inbox",
    ].join("\n");
}

async function handleGameCommand(chatId, userId, argsText) {
    const parts = argsText.trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || "").toLowerCase();
    const coins = getCoins(userId);

    if (!sub) {
        return sendText(
            chatId,
            [
                `GAME (Xu của bạn: ${coins})`,
                "- .game coin : Xem xu",
                "- .game tx <tai|xiu> <tiền> : Tài Xỉu",
                "- .game kbb <keo|bua|bao> <tiền> : Kéo Búa Bao",
                "- .game doanso <1-100> : Đoán số (bắt đầu hoặc đoán)",
                "- .game reset : Nạp lại 1000 xu nếu hết",
            ].join("\n")
        );
    }

    if (sub === "coin") {
        return sendText(chatId, `Số dư của bạn: ${coins} xu.`);
    }

    if (sub === "reset") {
        if (coins >= 100) return sendText(chatId, `Bạn vẫn còn ${coins} xu, chưa cần reset.`);
        state.wallets[String(userId)] = 1000;
        saveData();
        return sendText(chatId, "Đã nạp lại 1000 xu.");
    }

    if (sub === "tx") {
        const pick = (parts[1] || "").toLowerCase();
        const bet = Number(parts[2] || 100);
        if (!["tai", "xiu"].includes(pick) || !Number.isFinite(bet) || bet <= 0) {
            return sendText(chatId, "Dùng: .game tx <tai|xiu> <tiền>");
        }
        if (bet > coins) return sendText(chatId, `Không đủ xu (hiện có ${coins}).`);

        const dice = [
            1 + Math.floor(Math.random() * 6),
            1 + Math.floor(Math.random() * 6),
            1 + Math.floor(Math.random() * 6),
        ];
        const sum = dice[0] + dice[1] + dice[2];
        const isTriple = dice[0] === dice[1] && dice[1] === dice[2];
        const result = isTriple ? "bao" : sum >= 11 ? "tai" : "xiu";
        const win = result === pick;
        const after = addCoins(userId, win ? bet : -bet);
        saveData();
        return sendText(
            chatId,
            `Xúc xắc: ${dice.join(" - ")} (tổng ${sum} -> ${result.toUpperCase()}). Bạn ${win ? "THẮNG" : "THUA"} ${bet} xu. Còn: ${after} xu.`
        );
    }

    if (sub === "kbb") {
        const pick = (parts[1] || "").toLowerCase();
        const bet = Number(parts[2] || 100);
        const map = { keo: "Kéo", bua: "Búa", bao: "Bao" };
        if (!map[pick] || !Number.isFinite(bet) || bet <= 0) {
            return sendText(chatId, "Dùng: .game kbb <keo|bua|bao> <tiền>");
        }
        if (bet > coins) return sendText(chatId, `Không đủ xu (hiện có ${coins}).`);

        const keys = ["keo", "bua", "bao"];
        const botPick = keys[Math.floor(Math.random() * 3)];
        let outcome = "hoa";
        if (
            (pick === "keo" && botPick === "bao") ||
            (pick === "bua" && botPick === "keo") ||
            (pick === "bao" && botPick === "bua")
        ) {
            outcome = "thang";
        } else if (pick !== botPick) {
            outcome = "thua";
        }

        const delta = outcome === "thang" ? bet : outcome === "thua" ? -bet : 0;
        const after = addCoins(userId, delta);
        saveData();
        return sendText(
            chatId,
            `Bạn: ${map[pick]} | Bot: ${map[botPick]} -> ${outcome.toUpperCase()} (${delta >= 0 ? "+" : ""}${delta} xu). Còn: ${after} xu.`
        );
    }

    if (sub === "doanso") {
        const key = `${chatId}:${userId}`;
        const guess = Number(parts[1]);
        if (!state.games[key]) {
            state.games[key] = { target: 1 + Math.floor(Math.random() * 100), tries: 0 };
            saveData();
            if (!Number.isInteger(guess)) {
                return sendText(chatId, "Đã bắt đầu Đoán số (1-100). Gõ: .game doanso <số>");
            }
        }
        if (!Number.isInteger(guess) || guess < 1 || guess > 100) {
            return sendText(chatId, "Nhập số nguyên từ 1 đến 100: .game doanso <số>");
        }
        const g = state.games[key];
        g.tries += 1;
        if (guess === g.target) {
            const reward = Math.max(50, 300 - (g.tries - 1) * 30);
            delete state.games[key];
            const after = addCoins(userId, reward);
            saveData();
            return sendText(chatId, `Chuẩn luôn! Số bí mật là ${g.target} sau ${g.tries} lần (+${reward} xu, còn ${after} xu).`);
        }
        saveData();
        return sendText(chatId, guess < g.target ? `Lần ${g.tries}: Cao hơn ${guess}.` : `Lần ${g.tries}: Thấp hơn ${guess}.`);
    }

    return sendText(chatId, "Lệnh game không hợp lệ. Gõ .game để xem hướng dẫn.");
}

async function handleWeather(chatId, city) {
    const q = (city || "Ha Noi").trim();
    if (!WEATHER_API_KEY) {
        return sendText(chatId, "Chưa cấu hình WEATHER_API_KEY trên Render.");
    }
    try {
        const url = `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(WEATHER_API_KEY)}&q=${encodeURIComponent(q)}&lang=vi`;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok || !data?.current) {
            return sendText(chatId, `Không lấy được thời tiết cho "${q}".`);
        }
        return sendText(
            chatId,
            `Thời tiết ${data.location.name}: ${data.current.condition.text}, ${data.current.temp_c}°C, độ ẩm ${data.current.humidity}%.`
        );
    } catch {
        return sendText(chatId, "Lỗi kết nối API thời tiết.");
    }
}

async function handleFx(chatId, baseRaw) {
    const base = (baseRaw || "USD").trim().toUpperCase();
    try {
        const res = await fetch(FX_API_URL);
        const data = await res.json();
        const rates = data?.rates;
        if (!rates?.VND || !rates[base]) {
            return sendText(chatId, `Không hỗ trợ mã tiền tệ "${base}".`);
        }
        const vndPerBase = rates.VND / rates[base];
        return sendText(chatId, `Tỷ giá 1 ${base} ≈ ${Math.round(vndPerBase).toLocaleString("vi-VN")} VND.`);
    } catch {
        return sendText(chatId, "Không lấy được dữ liệu tỷ giá.");
    }
}

async function handleExternalEndpoint(chatId, label, endpoint, queryKey, value) {
    if (!endpoint) {
        return sendText(chatId, `${label} chưa cấu hình endpoint API trên Render.`);
    }
    if (!value) {
        return sendText(chatId, `Thiếu tham số cho ${label}.`);
    }
    try {
        const sep = endpoint.includes("?") ? "&" : "?";
        const res = await fetch(`${endpoint}${sep}${encodeURIComponent(queryKey)}=${encodeURIComponent(value)}`);
        const text = await res.text();
        return sendText(chatId, `${label}: ${text.slice(0, 1200) || "Không có dữ liệu."}`);
    } catch {
        return sendText(chatId, `Lỗi gọi API ${label}.`);
    }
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

        const hasMention = /@\S+/.test(rawText) || Boolean(quotedText);
        if (!isPrivate && !cleaned.startsWith(".") && !hasMention) {
            return res.send("OK");
        }

        if (role !== "owner" && state.muted.has(userId)) {
            return res.send("OK");
        }

        // Lệnh cứng / API tách hẳn khỏi Gemini
        if (/^\.menu$/i.test(cleaned)) {
            await sendText(chatId, buildMenuText());
            return res.send("OK");
        }

        if (/^\.bot$/i.test(cleaned)) {
            await sendText(chatId, `Bot Pat Dan (Gateway)\n- Role: ${role}\n- User ID: ${userId}`);
            return res.send("OK");
        }

        if (/^\.info$/i.test(cleaned)) {
            await sendText(
                chatId,
                `Thông tin tài khoản\n- User ID: ${userId}\n- Role: ${role}\n- Xu game: ${getCoins(userId)}`
            );
            return res.send("OK");
        }

        if (/^\.status$/i.test(cleaned)) {
            await sendText(
                chatId,
                `Trạng thái hệ thống\n- Uptime: ${formatUptime(Date.now() - startedAt)}\n- Model: ${GEMINI_MODEL}\n- Inbox lưu: ${state.inbox.length}`
            );
            return res.send("OK");
        }

        const mGame = cleaned.match(/^\.game(?:\s+([\s\S]+))?$/i);
        if (mGame) {
            await handleGameCommand(chatId, userId, mGame[1] || "");
            return res.send("OK");
        }

        const mWeather = cleaned.match(/^\.thoitiet(?:\s+(.+))?$/i);
        if (mWeather) {
            await handleWeather(chatId, mWeather[1] || "Ha Noi");
            return res.send("OK");
        }

        const mFx = cleaned.match(/^\.tygia(?:\s+(\S+))?$/i);
        if (mFx) {
            await handleFx(chatId, mFx[1] || "USD");
            return res.send("OK");
        }

        const mPlate = cleaned.match(/^\.phatnguoi(?:\s+(.+))?$/i);
        if (mPlate) {
            await handleExternalEndpoint(chatId, "Phạt nguội", PHATNGUOI_API_URL, "plate", (mPlate[1] || "").trim());
            return res.send("OK");
        }

        if (/^\.news$/i.test(cleaned)) {
            await handleExternalEndpoint(chatId, "Tin tức", NEWS_API_URL, "limit", "5");
            return res.send("OK");
        }

        const mDl = cleaned.match(/^\.dl(?:\s+(\S+))?$/i);
        if (mDl) {
            await handleExternalEndpoint(chatId, "Downloader", DL_API_URL, "url", (mDl[1] || "").trim());
            return res.send("OK");
        }

        if (/^\.thathinh$/i.test(cleaned)) {
            const reply = await askGemini(role, userId, "Viết 1 câu thả thính ngắn gọn, tự nhiên, có dấu.");
            await sendText(chatId, reply);
            return res.send("OK");
        }

        if (role !== "owner") {
            state.inbox.push({ at: Date.now(), userId, chatId, text: rawText });
            saveData();
        }

        const mChat = cleaned.match(/^\.chat(?:\s+([\s\S]+))?$/i);
        const corePrompt = mChat ? (mChat[1] || "Xin chào").trim() : cleaned;
        const prompt = quotedText ? `${corePrompt || "Tóm tắt"}\n\n[Quoted]:\n${quotedText}` : corePrompt;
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