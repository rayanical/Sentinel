import { telegramChannel } from "eve/channels/telegram";
import { call } from "eve/events";
import { toolResultFrom } from "eve/tools";
import {
  recordTelegramSession,
  resolveTelegramMessage,
  telegramSessionUser,
} from "../lib/telegram_auth";
import {
  cancelDraftApprovals,
  handleDraftCallback,
  showDraftApproval,
} from "../lib/telegram_gmail";
import createGmailDraft from "../tools/create_gmail_draft";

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
    "call.settled": async (event, ctx) => {
      const result = toolResultFrom(
        call(ctx.view, event.data.callId),
        createGmailDraft,
      );
      if (
        result?.output.status === "created" &&
        result.output.approvalId &&
        ctx.channel.telegram.chatId
      ) {
        await showDraftApproval(
          telegramSessionUser(ctx.session.auth.current),
          ctx.channel.telegram.chatId,
          result.output.approvalId,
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
