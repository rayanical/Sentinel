import { queryOptions } from "@tanstack/react-query";
import { getProfileSettings, listPlaidItems } from "./api";

export const setupQueryKeys = {
  plaidItems: (userId: string) => ["setup", userId, "plaid-items"] as const,
  profile: (userId: string) => ["setup", userId, "profile"] as const,
};

export function plaidItemsQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => listPlaidItems(accessToken),
    queryKey: setupQueryKeys.plaidItems(userId),
  });
}

export function profileQueryOptions(userId: string, accessToken: string) {
  return queryOptions({
    queryFn: () => getProfileSettings(accessToken),
    queryKey: setupQueryKeys.profile(userId),
  });
}
