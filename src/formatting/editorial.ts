import type { BlockInput, EditorialProfile, PageContentDraft, TextSpan } from "../types.js";

const PROFILE_EMOJI: Record<EditorialProfile, string> = {
  operational: "🗂️",
  document: "📝",
  announcement: "🚀",
};

const KEYWORD_EMOJI: Array<[RegExp, string]> = [
  [/\blaunch|release|announcement|campaign\b/i, "🚀"],
  [/\bbrief|doc|document|spec|proposal\b/i, "📝"],
  [/\bmeeting|sync|agenda\b/i, "📅"],
  [/\broadmap|plan|strategy\b/i, "🧭"],
  [/\bsales|crm|pipeline|lead\b/i, "💼"],
  [/\bbug|incident|issue\b/i, "🛠️"],
  [/\bfinance|budget|invoice\b/i, "💰"],
];

export function normalizePageDraft(draft: PageContentDraft): PageContentDraft {
  const title = draft.title.trim();
  const summary = draft.summary?.trim();
  const blocks = draft.blocks.map(normalizeBlock).filter(Boolean) as BlockInput[];
  const normalizedBlocks = blocks.length > 0 ? blocks : buildFallbackBlocks(title, summary, draft.profile);

  const prefixedBlocks =
    summary && !startsWithSummaryBlock(normalizedBlocks)
      ? [buildSummaryCallout(summary, draft.profile), ...normalizedBlocks]
      : normalizedBlocks;

  return {
    ...draft,
    title,
    summary,
    iconEmoji: draft.iconEmoji?.trim() || suggestEmoji(title, draft.profile),
    coverUrl: draft.coverUrl?.trim(),
    blocks: prefixedBlocks,
  };
}

export function suggestEmoji(title: string, profile: EditorialProfile): string {
  for (const [pattern, emoji] of KEYWORD_EMOJI) {
    if (pattern.test(title)) return emoji;
  }

  return PROFILE_EMOJI[profile];
}

export function markdownToSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  const pattern = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|_([^_]+)_|`([^`]+)`)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      spans.push({ text: text.slice(lastIndex, index) });
    }

    if (match[2] && match[3]) {
      spans.push({ text: match[2], linkUrl: match[3] });
    } else if (match[4]) {
      spans.push({ text: match[4], bold: true });
    } else if (match[5]) {
      spans.push({ text: match[5], italic: true });
    } else if (match[6]) {
      spans.push({ text: match[6], code: true });
    }

    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) {
    spans.push({ text: text.slice(lastIndex) });
  }

  return spans.filter((span) => span.text.length > 0);
}

function buildFallbackBlocks(title: string, summary: string | undefined, profile: EditorialProfile): BlockInput[] {
  const summaryText = summary || `Page created for "${title}" using the ${profile} editorial profile.`;
  return [
    buildSummaryCallout(summaryText, profile),
    {
      type: "heading_2",
      text: profile === "announcement" ? "Highlights" : "Details",
    },
    {
      type: "paragraph",
      text: "Add the core content here and refine it with the agent as needed.",
    },
  ];
}

function startsWithSummaryBlock(blocks: BlockInput[]): boolean {
  const first = blocks[0];
  return first?.type === "callout" || first?.type === "quote";
}

function buildSummaryCallout(summary: string, profile: EditorialProfile): BlockInput {
  return {
    type: "callout",
    emoji: PROFILE_EMOJI[profile],
    color: profile === "announcement" ? "blue_background" : "gray_background",
    text: summary,
  };
}

function normalizeBlock(block: BlockInput): BlockInput | null {
  if (block.type === "divider") return block;
  if (block.type === "image" && !block.url) return null;

  const text = block.text?.trim();
  const caption = block.caption?.trim();
  const children = block.children?.map(normalizeBlock).filter(Boolean) as BlockInput[] | undefined;

  return {
    ...block,
    text,
    caption,
    url: block.url?.trim(),
    emoji: block.emoji?.trim(),
    children,
    spans: block.spans?.filter((span) => span.text.trim().length > 0),
  };
}
