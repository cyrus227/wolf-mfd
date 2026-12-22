// Bilingual (English + Traditional Chinese) typo-tolerant fuzzy search
// (TASK-010Q). Pure and dependency-free so Controls/Settings filtering
// and unit tests share exactly the same matching rules.

/** Ordered subsequence: every token char appears in order in haystack. */
function isSubsequence(token: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) {
    if (ch === token[i]) i += 1;
    if (i === token.length) return true;
  }
  return i === token.length;
}

/**
 * Levenshtein distance with an upper bound: returns a value > limit as
 * soon as the distance provably exceeds it (length gap or a whole DP
 * row above the limit), so long word lists stay cheap per keystroke.
 */
function boundedLevenshtein(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > limit) return limit + 1;
    prev = curr;
  }
  return prev[b.length];
}

function tokenMatches(token: string, haystack: string, words: string[]): boolean {
  if (haystack.includes(token)) return true;
  if (token.length >= 2 && isSubsequence(token, haystack)) return true;
  const limit = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
  if (limit === 0) return false;
  return words.some((word) => boundedLevenshtein(token, word, limit) <= limit);
}

/**
 * True when every whitespace-separated query token matches the joined
 * fields by substring, ordered subsequence (token length >= 2), or
 * bounded Levenshtein typo distance against individual words
 * (<= 1 for length >= 4, <= 2 for length >= 7). Empty query matches all.
 */
export function fuzzyMatch(
  query: string,
  fields: (string | null | undefined)[],
): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = fields
    .filter((f): f is string => typeof f === 'string' && f.length > 0)
    .join(' ')
    .toLowerCase();
  if (!haystack) return false;
  const words = haystack.split(/[^a-z0-9\u4e00-\u9fff]+/i).filter(Boolean);
  return tokens.every((token) => tokenMatches(token, haystack, words));
}
