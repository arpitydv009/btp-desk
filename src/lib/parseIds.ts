export interface ParseResult {
  ids: number[];
  error: string | null;
}

const MAX_RANGE = 1000;
const MAX_TOTAL = 5000;

/**
 * Accepts ranges and lists, in any mix:  "48-56"   "48, 50, 53"   "48-52, 54, 56"
 * This only parses; it never compares against previously used IDs (no clash detection).
 */
export function parsePhotoIds(input: string): ParseResult {
  const text = input
    .replace(/[‒-―−]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .trim();
  if (!text) return { ids: [], error: 'Enter the photo IDs' };

  const ids: number[] = [];

  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a > b) return { ids: [], error: `Range ${part} runs backwards` };
      if (b - a + 1 > MAX_RANGE) return { ids: [], error: `Range ${part} is too large` };
    } else if (/^\d+$/.test(part)) {
    } else {
      return { ids: [], error: `"${part}" is not a number or a range` };
    }
    if (ids.length > MAX_TOTAL) return { ids: [], error: 'Too many photo IDs in one entry' };
  }

  if (ids.length === 0) return { ids: [], error: 'Enter the photo IDs' };
  return { ids, error: null };
}
