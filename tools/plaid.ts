import { Tool } from "@vercel/eve";
import { Configuration, PlaidApi, PlaidEnvironments, TransactionsSyncRequest } from "plaid";

const configuration = new Configuration({
  basePath: PlaidEnvironments.development,
  baseOptions: {
    headers: {
      'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID,
      'PLAID-SECRET': process.env.PLAID_SECRET,
    },
  },
});

const client = new PlaidApi(configuration);

export const plaidTools = {
  syncTransactions: new Tool({
    description: "Fetch transaction deltas using Plaid Sync. Supports pagination and cursor management.",
    parameters: {
      type: "object",
      properties: {
        access_token: { type: "string" },
        cursor: { type: "string", description: "The cursor for the next batch of transactions." },
      },
      required: ["access_token"],
    },
    execute: async ({ access_token, cursor }) => {
      const request: TransactionsSyncRequest = {
        access_token,
        cursor,
        count: 500,
      };
      const response = await client.transactionsSync(request);
      return {
        added: response.data.added,
        modified: response.data.modified,
        removed: response.data.removed,
        next_cursor: response.data.next_cursor,
        has_more: response.data.has_more,
      };
    },
  }),
  
  getHistoricalBaseline: new Tool({
    description: "Fetch historical transactions to establish a spending baseline for a user.",
    parameters: {
      type: "object",
      properties: {
        access_token: { type: "string" },
        days: { type: "number", default: 90 },
      },
      required: ["access_token"],
    },
    execute: async ({ access_token, days }) => {
      const end_date = new Date().toISOString().split('T')[0];
      const start_date = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const response = await client.transactionsGet({
        access_token,
        start_date,
        end_date,
      });
      return response.data.transactions;
    },
  }),
};
