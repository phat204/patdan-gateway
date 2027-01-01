const BASE_URL = process.env.WEBHOOK_URL || "http://localhost:3000/webhook";
const SECRET = process.env.WEBHOOK_SECRET || "";
const OWNER_ID = process.env.OWNER_ID || "df4ed395dec1379f6ed0";
const TEST_CHAT_ID = process.env.TEST_CHAT_ID || "group_1001";

function buildPayload({
    messageId,
    chatId = TEST_CHAT_ID,
    chatType = "GROUP",
    userId = OWNER_ID,
    name = "Tester",
    text = ".menu",
    quotedText = "",
    quotedUid = "",
}) {
    const payload = {
        message_id: messageId,
        chat_type: chatType,
        sender_id: userId,
        sender_name: name,
        message: {
            message_id: messageId,
            from: { id: userId, name },
            chat: { id: chatId, chat_type: chatType },
            text,
        },
    };

    if (quotedText) {
        payload.message.reply_to_message = {
            message_id: `prev_${messageId}`,
            from: { id: quotedUid || "user_999", name: "Người gửi trước" },
            text: quotedText,
        };
    }

    return payload;
}

async function sendCase(label, payload) {
    const url = SECRET ? `${BASE_URL}?key=${encodeURIComponent(SECRET)}` : BASE_URL;
    const headers = { "Content-Type": "application/json; charset=UTF-8" };
    if (SECRET) headers["x-bot-api-secret-token"] = SECRET;

    const started = Date.now();
    const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
    });
    const body = await res.text();
    console.log(`[${label}] HTTP ${res.status} (${Date.now() - started}ms) -> ${body}`);
}

async function run() {
    const ts = Date.now();

    // 1. Nhóm: kiểm tra replyCtx + reaction cơ bản
    await sendCase(
        "group_menu",
        buildPayload({
            messageId: `msg_${ts}_1`,
            userId: "user_guest_01",
            name: "Minh",
            text: ".menu",
        })
    );

    // 2. Nhóm: vào game & chơi nối từ
    await sendCase(
        "game_enter",
        buildPayload({
            messageId: `msg_${ts}_2`,
            userId: "user_guest_01",
            name: "Minh",
            text: ".game",
        })
    );
    await sendCase(
        "noitu_1",
        buildPayload({
            messageId: `msg_${ts}_3`,
            userId: "user_guest_01",
            name: "Minh",
            text: ".nt học hành",
        })
    );
    await sendCase(
        "noitu_self_blocked",
        buildPayload({
            messageId: `msg_${ts}_3b`,
            userId: "user_guest_01",
            name: "Minh",
            text: ".nt hành lang",
        })
    );
    await sendCase(
        "noitu_2_other_player",
        buildPayload({
            messageId: `msg_${ts}_4`,
            userId: "user_guest_02",
            name: "Lan",
            text: ".nt hành trình",
        })
    );

    // 3. Nhóm: quote + tóm tắt
    await sendCase(
        "quote_summary",
        buildPayload({
            messageId: `msg_${ts}_5`,
            userId: OWNER_ID,
            name: "Owner",
            text: "tóm tắt giúp",
            quotedText: "Deploy xong bot lên Render nhớ kiểm tra atomic write của data.json và log reaction.",
            quotedUid: "user_guest_01",
        })
    );

    // 4. Private: guest phải bị bỏ qua (200 OK rỗng), owner được dùng
    await sendCase(
        "private_guest_blocked",
        buildPayload({
            messageId: `msg_${ts}_6`,
            chatId: "user_guest_01",
            chatType: "PRIVATE",
            userId: "user_guest_01",
            name: "Minh",
            text: ".bot",
        })
    );

    // 0. Nhóm: tag bot rõ ràng cho .menu & .game
    await sendCase(
        "group_menu_mention",
        buildPayload({
            messageId: `msg_${ts}_0a`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .menu",
        })
    );
    await sendCase(
        "group_game_mention",
        buildPayload({
            messageId: `msg_${ts}_0b`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .game",
        })
    );

    // 2b. Điểm danh lần 1 & lần 2 (kiểm tra lịch theo ngày VN + chống trùng ngày)
    await sendCase(
        "checkin_first",
        buildPayload({
            messageId: `msg_${ts}_dd1`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .dd",
        })
    );
    await sendCase(
        "checkin_repeat",
        buildPayload({
            messageId: `msg_${ts}_dd2`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .dd",
        })
    );

    // 2c. Guest gọi lệnh Owner -> phải bị chặn
    await sendCase(
        "guest_owner_cmd_blocked",
        buildPayload({
            messageId: `msg_${ts}_own1`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .status",
        })
    );

    // 2d. Thoát game
    await sendCase(
        "game_exit",
        buildPayload({
            messageId: `msg_${ts}_exit`,
            userId: "user_guest_01",
            name: "Minh",
            text: "@Bot Pat Dan .game off",
        })
    );
}

run().catch((err) => {
    console.error("[test-webhook failed]", err);
    process.exit(1);
});