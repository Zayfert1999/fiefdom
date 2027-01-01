// Сравнение пресетов и секций независимо от порядка ключей.
/** Сравнение двух кусков параметров независимо от порядка ключей */
const stableStringify = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
      : v
  );

export const paramsDiffer = (a: unknown, b: unknown): boolean => stableStringify(a) !== stableStringify(b);
