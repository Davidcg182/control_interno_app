import type { Result } from '@app/kernel/result';

// Checks the rules and stores the event. When the store refuses it, another decision arrived
// first: checking again gives the operator the reason, or the same event already stored.
export async function decide<T extends { readonly status: 'new' | 'repeated' }, E extends string>(
  check: () => Promise<Result<T, E>>,
  save: (checked: T) => Promise<boolean>,
): Promise<Result<T, E>> {
  const checked = await check();
  if (!checked.ok || checked.value.status === 'repeated') return checked;
  if (await save(checked.value)) return checked;
  const again = await check();
  if (again.ok && again.value.status === 'new') {
    throw new Error('The store refused an event that the rules allow');
  }
  return again;
}
