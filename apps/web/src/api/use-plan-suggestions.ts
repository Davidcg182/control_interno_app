import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiProblem } from '@/api/client';
import {
  auditPlanQueryOptions,
  auditRegulationsQueryOptions,
  planSuggestionsQueryOptions,
  rejectPlanSuggestion,
  suggestAuditPlan,
} from '@/api/audits';
import { useAttemptKey } from '@/api/use-attempt-key';

/** What the assistant proposed for a plan and nobody has decided, and how to ask and reject. */
export function usePlanSuggestions(
  auditId: string,
  { enabled, revision }: { enabled: boolean; revision: number },
) {
  const queryClient = useQueryClient();
  const attempt = useAttemptKey();
  const [onBackup, setOnBackup] = useState(false);
  const options = planSuggestionsQueryOptions(auditId);
  const { data } = useQuery({ ...options, enabled });

  const remove = (ids: readonly string[]) => {
    queryClient.setQueryData(
      options.queryKey,
      (current) =>
        current && {
          ...current,
          suggestions: current.suggestions.filter(({ id }) => !ids.includes(id)),
        },
    );
  };
  const readAgain = (queryKey: readonly unknown[]) =>
    queryClient.invalidateQueries({ queryKey, exact: true });

  const ask = useMutation({
    mutationFn: async () => {
      const key = attempt.keyFor({ auditId, revision });
      setOnBackup(false);
      try {
        return await suggestAuditPlan(auditId, key);
      } catch (error) {
        if (!(error instanceof ApiProblem) || error.code !== 'assistant_backup_available') {
          throw error;
        }
        setOnBackup(true);
        return await suggestAuditPlan(auditId, key, true);
      }
    },
    onSuccess: (proposed) => {
      attempt.reset();
      queryClient.setQueryData(options.queryKey, proposed);
    },
    onError: async (error) => {
      // The plan or the norms are not what this page shows.
      if (!(error instanceof ApiProblem) || ![403, 409].includes(error.status)) return;
      await readAgain(auditPlanQueryOptions(auditId).queryKey);
      await readAgain(auditRegulationsQueryOptions(auditId).queryKey);
    },
  });
  const reject = useMutation({
    mutationFn: (suggestionId: string) => rejectPlanSuggestion(auditId, suggestionId),
    onSuccess: (_answer, suggestionId) => {
      remove([suggestionId]);
    },
  });

  return {
    data,
    pending: data?.suggestions ?? [],
    ask,
    // The main assistant ran out, and the free version is the one answering.
    onBackup,
    reject,
    // Out at once, and read again: one whose text did not stay in the plan is still pending.
    saved: (acceptedIds: readonly string[]) => {
      if (acceptedIds.length === 0) return;
      remove(acceptedIds);
      void readAgain(options.queryKey);
    },
  };
}

export type PlanSuggestions = ReturnType<typeof usePlanSuggestions>;
