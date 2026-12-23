// An allow-list: a field added to the stored type never leaves through a view by accident. A
// missing optional field stays missing.
export const pick = <T extends object, K extends keyof T>(
  value: T,
  ...keys: readonly K[]
): Pick<T, K> =>
  Object.fromEntries(keys.filter((key) => key in value).map((key) => [key, value[key]])) as Pick<
    T,
    K
  >;
