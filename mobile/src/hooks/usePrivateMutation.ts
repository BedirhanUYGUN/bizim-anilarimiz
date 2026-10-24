import { useMutation, type MutateOptions, type UseMutationOptions } from "@tanstack/react-query";

import { assertPrivateCacheEpoch, getPrivateCacheEpoch } from "../lib/relationshipCache";

type ScopedVariables<T> = { epoch: number; value: T };

function scopedCallbacks<TData, TError, TVariables, TContext>(
  options?: MutateOptions<TData, TError, TVariables, TContext>,
): MutateOptions<TData, TError, ScopedVariables<TVariables>, TContext> {
  return {
    onSuccess: (data, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      options?.onSuccess?.(data, scope.value, context, mutationContext);
    },
    onError: (error, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      options?.onError?.(error, scope.value, context, mutationContext);
    },
    onSettled: (data, error, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      options?.onSettled?.(data, error, scope.value, context, mutationContext);
    },
  };
}

/** Keep an old request's optimistic rollback/result outside a new private scope. */
export function usePrivateMutation<TData, TError = Error, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext | undefined>,
  policy: { changesPrivateScope?: boolean } = {},
) {
  // Async producers may retain this render's mutate callback through uploads.
  // They must not adopt credentials from a later render's account/relationship.
  const renderEpoch = getPrivateCacheEpoch();
  const mutation = useMutation<TData, TError, ScopedVariables<TVariables>, TContext | undefined>({
    ...options,
    mutationFn: (scope, mutationContext) => {
      // Runs again on an offline resume/retry, using this invocation's epoch.
      assertPrivateCacheEpoch(scope.epoch);
      return options.mutationFn!(scope.value, mutationContext);
    },
    onMutate: async (scope, mutationContext) => {
      assertPrivateCacheEpoch(scope.epoch);
      const value = await options.onMutate?.(scope.value, mutationContext);
      assertPrivateCacheEpoch(scope.epoch);
      return value;
    },
    onSuccess: (data, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      const completion = options.onSuccess?.(data, scope.value, context, mutationContext);
      // Relationship actions synchronously replace the boundary before awaiting
      // fresh queries. Their own UI callback belongs to that accepted new scope.
      if (policy.changesPrivateScope) scope.epoch = getPrivateCacheEpoch();
      return completion;
    },
    onError: (error, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      return options.onError?.(error, scope.value, context, mutationContext);
    },
    onSettled: (data, error, scope, context, mutationContext) => {
      if (scope.epoch !== getPrivateCacheEpoch()) return;
      return options.onSettled?.(data, error, scope.value, context, mutationContext);
    },
  });
  return {
    ...mutation,
    variables: mutation.variables?.value,
    mutate: (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext | undefined>) =>
      mutation.mutate({ epoch: renderEpoch, value: variables }, scopedCallbacks(callbacks)),
    mutateAsync: (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext | undefined>) =>
      mutation.mutateAsync({ epoch: renderEpoch, value: variables }, scopedCallbacks(callbacks)),
  };
}
