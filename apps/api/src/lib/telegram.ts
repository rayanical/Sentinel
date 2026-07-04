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

  await bot.api.sendMessage(chatId, normalizeTelegramText(text));
  return true;
}

export function normalizeTelegramText(text: string) {
  return text
    .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/gm, "$1$2")
    .replace(/(^|\s)_([^_\n]+)_(?=\s|[.,!?]|$)/gm, "$1$2")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
