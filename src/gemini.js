import { GEMINI_API_KEY, GEMINI_MODEL } from "./config.js";
import { setApiHealth } from "./storage.js";

function buildStyleRule(role, isPrivate) {
    const scope = isPrivate ? "chat riêng" : "nhóm chat (trả lời ngắn, gọn ý)";
    if (role === "owner") {
        return `Vai trò chủ nhân (owner) ở ${scope}: nói chuyện thoáng, thoải mái, tự nhiên, thẳng ý, không khách sáo.`;
    }
    if (role === "family" || role === "friend") {
        return `Vai trò ${role} ở ${scope}: nói chuyện hài hước, lầy nhẹ, thân thiện nhưng dễ đọc, không thô tục.`;
    }
    return `Vai trò người lạ (client) ở ${scope}: giữ thái độ nghiêm túc, chuẩn mực, ngắn gọn, không suồng sã.`;
}

export async function askGemini(role, userId, isPrivate, prompt, extraRule = "") {
    const model = GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const systemText = [
        "Bạn là Bot Pat Dan.",
        "Luôn viết tiếng Việt có dấu chuẩn, tự nhiên, plain text, không dùng **markdown**.",
        buildStyleRule(role, isPrivate),
        "Không tự bịa trạng thái hệ thống, quyền quản trị nhóm Zalo (kick/duyệt/khóa chat) hay danh sách lệnh không có thật.",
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
            setApiHealth(false, `Gemini ${res.status}`);
            console.error(`[Gemini ${res.status}] model=${model} desc=${data?.error?.message || "unknown"}`);
            return "Bot đang bận, thử lại sau nhé.";
        }
        setApiHealth(true);
        return data.candidates?.[0]?.content?.parts?.[0]?.text || "Bot đang bận, thử lại sau nhé.";
    } catch (err) {
        setApiHealth(false, "Gemini fetch");
        console.error("[Gemini fetch error]", err);
        return "Bot đang bận, thử lại sau nhé.";
    }
}