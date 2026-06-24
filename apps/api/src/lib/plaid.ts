import { parseServerEnv } from "@sentinel/config";
import { Configuration, PlaidApi, PlaidEnvironments } from "plaid";

type PlaidEnvironmentName = "sandbox" | "development" | "production";

const plaidEnvironmentMap: Record<PlaidEnvironmentName, string> = {
  development: PlaidEnvironments.development,
  production: PlaidEnvironments.production,
  sandbox: PlaidEnvironments.sandbox,
};

export function createPlaidClient(env: NodeJS.ProcessEnv = process.env) {
  const { PLAID_CLIENT_ID, PLAID_ENV, PLAID_SECRET } = parseServerEnv(env);

  if (!PLAID_CLIENT_ID || !PLAID_SECRET) {
    throw new Error(
      "PLAID_CLIENT_ID and PLAID_SECRET are required to create the Plaid client",
    );
  }

  return new PlaidApi(
    new Configuration({
      basePath: plaidEnvironmentMap[PLAID_ENV],
      baseOptions: {
        headers: {
          "PLAID-CLIENT-ID": PLAID_CLIENT_ID,
          "PLAID-SECRET": PLAID_SECRET,
        },
      },
    }),
  );
}
