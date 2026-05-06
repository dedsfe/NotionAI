const NOTION_ID_REGEX =
  /\b([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\b/gi;

export function normalizeNotionId(value: string): string {
  const compact = value.replace(/-/g, "").toLowerCase();
  if (compact.length !== 32) return value;
  return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
}

export function extractNotionIds(input: string): string[] {
  const matches = input.match(NOTION_ID_REGEX) ?? [];
  return [...new Set(matches.map(normalizeNotionId))];
}

export function extractQuotedPhrases(input: string): string[] {
  const matches = [...input.matchAll(/"([^"]+)"|'([^']+)'/g)]
    .map((match) => match[1] ?? match[2])
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) => value.trim());

  return [...new Set(matches)];
}
