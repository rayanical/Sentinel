import { Composio } from "@composio/core";
import { OpenAIResponsesProvider } from "@composio/openai";
import { parseServerEnv } from "@sentinel/config";

export function createComposioClient(env: NodeJS.ProcessEnv = process.env) {
  const { COMPOSIO_API_KEY } = parseServerEnv(env);

  return new Composio({
    apiKey: COMPOSIO_API_KEY,
    allowTracking: false,
    dangerouslyAllowAutoUploadDownloadFiles: false,
    host: "sentinel-agent",
    provider: new OpenAIResponsesProvider(),
    sensitiveFileUploadProtection: true,
  });
}
