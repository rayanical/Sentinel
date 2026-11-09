import { telegramChannel } from "eve/channels/telegram";
import {
  recordTelegramSession,
  resolveTelegramMessage,
  telegramSessionUser,
} from "../lib/telegram_auth";
import {
  cancelDraftApprovals,
  handleDraftCallback,
  showPendingDraftApproval,
} from "../lib/telegram_gmail";

export default telegramChannel({
  onMessage: async (ctx, message) => {
    const result = await resolveTelegramMessage(message, (text) =>
      ctx.telegram.sendMessage(text),
    );
    if (
      result?.auth &&
      /\b(no|don't send|do not send|cancel|edit|change|rewrite|revise)\b/i.test(
        message.text,
      )
    )
      await cancelDraftApprovals(telegramSessionUser(result.auth));
    return result;
  },
  onCallbackQuery: (ctx, query) => handleDraftCallback(query, ctx.telegram),
  events: {
    "turn.settled": async (_event, ctx) => {
      if (ctx.channel.telegram.chatId) {
        await showPendingDraftApproval(
          telegramSessionUser(ctx.session.auth.current),
          ctx.channel.telegram.chatId,
          ctx.channel.telegram,
        );
      }
    },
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
