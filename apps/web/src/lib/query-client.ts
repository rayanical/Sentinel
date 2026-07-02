import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export function createSentinelQueryClient() {
  return new QueryClient({
    defaultOptions: {
      mutations: {
        retry: false,
      },
      queries: {
        gcTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
        staleTime: 30 * 1000,
      },
    },
  });
}

export function shouldRetryQuery(failureCount: number, error: Error) {
  if (error instanceof ApiError && error.status < 500) {
    return false;
  }

  return failureCount < 1;
}
