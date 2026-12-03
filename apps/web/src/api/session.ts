import { actorSchema, logoutResponseSchema } from '@app/platform/contracts';
import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { getJson, postJson } from './client';

// No polling or focus refetch: every call wakes the database, which scales to zero.
export const meQueryOptions = queryOptions({
  queryKey: ['me'],
  queryFn: () => getJson('/api/me', actorSchema),
  staleTime: 5 * 60_000,
  refetchOnWindowFocus: false,
});

/** The signed-in actor; only valid under `_authenticated`, whose `beforeLoad` loads it. */
export const useActor = () => useSuspenseQuery(meQueryOptions).data;

export const logout = () => postJson('/api/auth/logout', logoutResponseSchema);
