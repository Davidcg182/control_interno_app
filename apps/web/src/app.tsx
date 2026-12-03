import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, type RouterHistory, RouterProvider } from '@tanstack/react-router';
import { isUnauthorized } from '@/api/client';
import { routeTree } from '@/routeTree.gen';
import type { RouterContext } from '@/router-context';

interface CreateAppOptions {
  navigateExternal: RouterContext['navigateExternal'];
  history?: RouterHistory;
}

export function createApp({ navigateExternal, history }: CreateAppOptions) {
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      // A 401 on data we already held means the session expired or was revoked. A 401 without
      // data is a first load, which the route guards handle; acting on it here would loop.
      onError: (error, query) => {
        if (!isUnauthorized(error) || query.state.data === undefined) return;
        queryClient.clear();
        void router.navigate({ to: '/' });
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient, navigateExternal },
    ...(history ? { history } : {}),
  });
  return { router, queryClient };
}

type AppRouter = ReturnType<typeof createApp>['router'];

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}

export function App({ router, queryClient }: { router: AppRouter; queryClient: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
