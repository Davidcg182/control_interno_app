import type { QueryClient } from '@tanstack/react-query';

export interface RouterContext {
  queryClient: QueryClient;
  /** Leaves the SPA with a full page load (identity provider logout). */
  navigateExternal: (url: string) => void;
}
