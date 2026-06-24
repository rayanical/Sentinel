import { parseServerEnv } from "@sentinel/config";
import { Bot } from "grammy";

export function createTelegramBot(env: NodeJS.ProcessEnv = process.env) {
  const { TELEGRAM_BOT_TOKEN } = parseServerEnv(env);

  if (!TELEGRAM_BOT_TOKEN) {
    throw new Error(
      "TELEGRAM_BOT_TOKEN is required to create the Telegram bot",
    );
  }

  return new Bot(TELEGRAM_BOT_TOKEN);
}
