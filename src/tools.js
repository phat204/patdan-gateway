import { WEATHER_API_KEY, FX_API_URL, PHATNGUOI_API_URL, NEWS_API_URL, DL_API_URL } from "./config.js";
import { sendText } from "./zalo.js";

export async function handleWeather(chatId, city) {
    const q = (city || "Ha Noi").trim();
    if (!WEATHER_API_KEY) return sendText(chatId, "Thiếu WEATHER_API_KEY.");
    try {
        const url = `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(WEATHER_API_KEY)}&q=${encodeURIComponent(q)}&lang=vi`;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok || !data?.current) return sendText(chatId, `Không tìm thấy "${q}".`);
        return sendText(
            chatId,
            `${data.location.name}: ${data.current.condition.text}, ${data.current.temp_c}°C, ẩm ${data.current.humidity}%.`
        );
    } catch {
        return sendText(chatId, "Lỗi API thời tiết.");
    }
}

export async function handleFx(chatId, baseRaw) {
    const base = (baseRaw || "USD").trim().toUpperCase();
    try {
        const res = await fetch(FX_API_URL);
        const data = await res.json();
        const rates = data?.rates;
        if (!rates?.VND || !rates[base]) return sendText(chatId, `Không rõ mã "${base}".`);
        const vnd = Math.round(rates.VND / rates[base]).toLocaleString("vi-VN");
        return sendText(chatId, `1 ${base} ≈ ${vnd} VND.`);
    } catch {
        return sendText(chatId, "Lỗi lấy tỷ giá.");
    }
}

async function handleExternalEndpoint(chatId, label, endpoint, queryKey, value) {
    if (!endpoint) return sendText(chatId, `${label} chưa cấu hình API.`);
    if (!value) return sendText(chatId, `Thiếu tham số cho ${label}.`);
    try {
        const sep = endpoint.includes("?") ? "&" : "?";
        const res = await fetch(`${endpoint}${sep}${encodeURIComponent(queryKey)}=${encodeURIComponent(value)}`);
        const text = await res.text();
        return sendText(chatId, `${label}: ${text.slice(0, 1200) || "Trống."}`);
    } catch {
        return sendText(chatId, `Lỗi gọi ${label}.`);
    }
}

export function handlePlate(chatId, plate) {
    return handleExternalEndpoint(chatId, "Phạt nguội", PHATNGUOI_API_URL, "plate", (plate || "").trim());
}

export function handleNews(chatId) {
    return handleExternalEndpoint(chatId, "Tin tức", NEWS_API_URL, "limit", "5");
}

export function handleDownloader(chatId, url) {
    return handleExternalEndpoint(chatId, "Downloader", DL_API_URL, "url", (url || "").trim());
}