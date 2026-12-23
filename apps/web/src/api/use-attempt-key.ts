import { useRef } from 'react';

// A retry of the same request must reuse its key, or a lost response would repeat it; other data
// is another request, with another key.
export function useAttemptKey() {
  const attempt = useRef<{ body: string; key: string } | null>(null);
  return {
    keyFor: (data: unknown): string => {
      const body = JSON.stringify(data);
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      return attempt.current.key;
    },
    reset: () => {
      attempt.current = null;
    },
  };
}
