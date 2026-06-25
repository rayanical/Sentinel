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

export function createOptionalTelegramBot(
  env: NodeJS.ProcessEnv = process.env,
) {
  const { TELEGRAM_BOT_TOKEN } = parseServerEnv(env);

  return TELEGRAM_BOT_TOKEN ? new Bot(TELEGRAM_BOT_TOKEN) : null;
}

export async function sendTelegramMessage(
  chatId: number,
  text: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const bot = createOptionalTelegramBot(env);

  if (!bot) {
    return false;
  }

  await bot.api.sendMessage(chatId, text);
  return true;
}
