import { queryOptions } from "@tanstack/react-query";
import {
  getProfileSettings,
  getTelegramLinkStatus,
  getWalletInstallation,
  listPlaidItems,
} from "./api";

export const setupQueryKeys = {
  plaidItems: (userId: string) => ["setup", userId, "plaid-items"] as const,
  profile: (userId: string) => ["setup", userId, "profile"] as const,
  telegram: (userId: string) => ["setup", userId, "telegram"] as const,
  wallet: (userId: string) => ["setup", userId, "wallet"] as const,
};

export function plaidItemsQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => listPlaidItems(accessToken),
    queryKey: setupQueryKeys.plaidItems(userId),
  });
}

export function telegramQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => getTelegramLinkStatus(accessToken),
    queryKey: setupQueryKeys.telegram(userId),
    refetchInterval: 15_000,
    refetchOnWindowFocus: "always",
  });
}

export function walletQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => getWalletInstallation(accessToken),
    queryKey: setupQueryKeys.wallet(userId),
  });
}

export function profileQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => getProfileSettings(accessToken),
    queryKey: setupQueryKeys.profile(userId),
  });
}
