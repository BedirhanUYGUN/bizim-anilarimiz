import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { captureException } from "./observability";
import { reconcileRelationshipCache } from "./relationshipCache";
import type { Couple } from "../types/api";

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onSuccess: (data, query) => {
      if (query.queryKey.length === 1 && query.queryKey[0] === "couple") {
        reconcileRelationshipCache(queryClient, data as Couple | null);
      }
    },
    onError: (error, query) => {
      if (error instanceof ApiError) return;
      captureException(error, {
        area: "react-query",
        kind: "query",
        queryHash: query.queryHash,
      });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (error instanceof ApiError) return;
      captureException(error, {
        area: "react-query",
        kind: "mutation",
        mutationKey: mutation.options.mutationKey,
      });
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Native lifecycle validates the relationship before opening the online gate.
      refetchOnReconnect: false,
      retry: (failureCount, error) => {
        if (error instanceof ApiError) {
          if (error.status === 0) return failureCount < 2;
          if (error.status >= 400 && error.status < 500) return false;
          return failureCount < 1;
        }
        return failureCount < 1;
      },
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      staleTime: 30_000,
      gcTime: 5 * 60_000,
    },
    mutations: {
      retry: false,
    },
  },
});
