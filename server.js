import express from "express";
import { PORT, GEMINI_MODEL } from "./src/config.js";
import { handleWebhook } from "./src/webhook.js";

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/", (_req, res) => {
    res.json({ status: "Bot Pat Dan gateway running", model: GEMINI_MODEL });
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.post("/webhook", handleWebhook);

app.listen(PORT, () => console.log(`Gateway running on http://localhost:${PORT}`));