import type { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createSentinelQueryClient } from "./lib/query-client";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const queryClient = createSentinelQueryClient();

  return createRouter({
    context: { queryClient },
    routeTree,
    scrollRestoration: true,
  });
}

export type RouterContext = {
  queryClient: QueryClient;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
