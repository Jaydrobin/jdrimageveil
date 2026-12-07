import { normalizeExceptionInput } from "../storage/exceptions";

// The ranges the stored settings accept (src/storage/schema.ts).
export const BLUR_RANGE = { min: 1, max: 100 } as const;
export const ICON_MAX_RANGE = { min: 1, max: 512 } as const;

const WILDCARD = "*.";

// Display order only; the stored order stays as it is. A domain sorts next to its wildcard, the
// exact host first.
export function displayOrder(entries: readonly string[]): string[] {
  const base = (entry: string) => (entry.startsWith(WILDCARD) ? entry.slice(WILDCARD.length) : entry);
  return [...entries].sort((a, b) => {
    const byBase = base(a).localeCompare(base(b), "en");
    return byBase !== 0 ? byBase : Number(a.startsWith(WILDCARD)) - Number(b.startsWith(WILDCARD));
  });
}

// A whole number in range, or null; the field shows the stored value back when it is null.
export function parseWholeNumber(text: string, range: { min: number; max: number }): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= range.min && value <= range.max ? value : null;
}

// The entry typed text would become when it is one the list already holds.
export function alreadyListed(input: string, entries: readonly string[]): string | null {
  const result = normalizeExceptionInput(input);
  return result.ok && entries.includes(result.entry) ? result.entry : null;
}
