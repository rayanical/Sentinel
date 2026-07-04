import { describe, expect, test } from "bun:test";
import { normalizeTelegramText } from "./telegram";

describe("Telegram plain-text normalization", () => {
  test("removes common model Markdown while preserving layout", () => {
    expect(
      normalizeTelegramText(
        "## **Assessment**\n\n*Likely explained*\n\n- `Receipt` matched\n> Stay cautious.\n",
      ),
    ).toBe("Assessment\n\nLikely explained\n- Receipt matched\nStay cautious.");
  });

  test("keeps ordinary punctuation and line breaks", () => {
    expect(
      normalizeTelegramText("Amount: $12.50\n- First item\n- Second item"),
    ).toBe("Amount: $12.50\n- First item\n- Second item");
  });
});
