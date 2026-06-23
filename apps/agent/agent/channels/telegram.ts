import { telegramUpdateSchema } from "@sentinel/schemas";
import { defineChannel, POST } from "eve/channels";

export default defineChannel({
  routes: [
    POST("/webhook", async (request, { send }) => {
      const update = telegramUpdateSchema.parse(await request.json());
      const text = update.message?.text ?? update.edited_message?.text ?? "";
      const session = await send(
        text || "Telegram update received without text.",
        {
          auth: null,
          continuationToken: String(
            update.message?.chat.id ??
              update.edited_message?.chat.id ??
              "telegram",
          ),
        },
      );

      return Response.json({ ok: true, sessionId: session.id });
    }),
  ],
});
