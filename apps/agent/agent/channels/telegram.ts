import { telegramChannel } from "eve/channels/telegram";
import {
  recordTelegramSession,
  resolveTelegramMessage,
  telegramSessionUser,
} from "../lib/telegram_auth";

export default telegramChannel({
  onMessage: (ctx, message) =>
    resolveTelegramMessage(message, (text) => ctx.telegram.sendMessage(text)),
  events: {
    "turn.started": async (_event, ctx) => {
      await recordTelegramSession({
        chatId: ctx.channel.telegram.chatId,
        sessionId: ctx.session.id,
        userId: telegramSessionUser(ctx.session.auth.current),
      });
      await ctx.channel.telegram.startTyping();
    },
  },
  turnPolicy: "queue",
  uploadPolicy: "disabled",
});
