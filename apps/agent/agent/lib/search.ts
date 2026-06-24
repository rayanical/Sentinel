import { parseServerEnv } from "@sentinel/config";
import { tavily } from "@tavily/core";

export function createSearchClient(env: NodeJS.ProcessEnv = process.env) {
  const { TAVILY_API_KEY } = parseServerEnv(env);

  return tavily({
    apiKey: TAVILY_API_KEY,
    clientName: "sentinel-agent",
  });
}
