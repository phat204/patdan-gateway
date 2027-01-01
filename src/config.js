export const {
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
    ZALO_REACTION_ENABLED = "true",
    ZALO_REACTION_METHOD = "sendReaction",
} = process.env;

export const PORT = process.env.PORT || 3000;

if (!ZALO_BOT_TOKEN || !GEMINI_API_KEY) {
    console.error("Thiếu ZALO_BOT_TOKEN hoặc GEMINI_API_KEY");
    process.exit(1);
}