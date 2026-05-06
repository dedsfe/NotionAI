import type { ActionPlan, DiscoveryContext, LLMConfig } from "../types.js";
import { ActionPlanSchema, isMutatingAction } from "../types.js";
import { extractJsonObject } from "../utils/json.js";

export interface PlanningInput {
  prompt: string;
  context: DiscoveryContext;
}

export class OpenAICompatiblePlanner {
  constructor(private readonly config: LLMConfig) {}

  async plan(input: PlanningInput): Promise<ActionPlan> {
    const body = {
      model: this.config.model,
      temperature: 0.2,
      response_format: {
        type: "json_object",
      },
      messages: [
        {
          role: "system",
          content: buildSystemPrompt(),
        },
        {
          role: "user",
          content: buildUserPrompt(input),
        },
      ],
    };

    const content = await this.requestChat(body);
    const parsed = ActionPlanSchema.parse(JSON.parse(extractJsonObject(content)));

    return {
      ...parsed,
      needsConfirmation: parsed.actions.some(isMutatingAction) || parsed.needsConfirmation,
      actions: parsed.actions.map((action) =>
        isMutatingAction(action)
          ? {
              ...action,
              requiresConfirmation: true,
            }
          : action,
      ),
    };
  }

  private async requestChat(body: Record<string, unknown>): Promise<string> {
    const url = new URL("chat/completions", ensureTrailingSlash(this.config.baseUrl));

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
      const fallbackAllowed =
        response.status === 400 && JSON.stringify(body.response_format ?? "").includes("json_object");
      if (fallbackAllowed) {
        return this.requestChatWithoutResponseFormat(body);
      }

      const text = await response.text();
      throw new Error(`LLM request failed (${response.status}): ${text}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    return extractAssistantContent(data);
  }

  private async requestChatWithoutResponseFormat(body: Record<string, unknown>): Promise<string> {
    const clonedBody = { ...body };
    delete clonedBody.response_format;

    const url = new URL("chat/completions", ensureTrailingSlash(this.config.baseUrl));
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(clonedBody),
      signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
      throw new Error(`LLM request failed (${response.status}): ${await response.text()}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    return extractAssistantContent(data);
  }
}

function buildSystemPrompt(): string {
  return [
    "You are the planning layer for a Notion assistant.",
    "Return a single JSON object and no prose.",
    "The backend executes deterministic tools; do not invent API calls.",
    "Use one of these editorial profiles: operational, document, announcement.",
    "When creating or rewriting pages, always provide a draft with:",
    "- title",
    "- iconEmoji when appropriate",
    "- profile",
    "- blocks with clear hierarchy",
    "Prefer stylish but restrained Notion formatting: headings, callouts, bullets, bold, links, images by external URL only.",
    "Never change the meaning of the user's content to make it prettier.",
    "If the request is ambiguous or target resolution is unsafe, set clarifyingQuestion and leave actions empty.",
    "Use trash_page or trash_row for delete-like requests instead of permanent deletion.",
    "Supported action types are:",
    "- search_pages",
    "- get_page",
    "- create_page",
    "- rewrite_page_content",
    "- update_page_metadata",
    "- trash_page",
    "- restore_page",
    "- create_database",
    "- get_data_source_schema",
    "- update_data_source_schema",
    "- query_data_source",
    "- create_row",
    "- update_row",
    "- trash_row",
    "For database work, the terminal UX says 'database' but execution targets data sources and rows.",
    "Every mutating action should include a concrete description of what it will do.",
  ].join("\n");
}

function buildUserPrompt(input: PlanningInput): string {
  return [
    `User prompt: ${input.prompt}`,
    "",
    "Resolved context:",
    formatContext(input.context),
    "",
    "Output JSON shape:",
    "{",
    '  "intent": "string",',
    '  "rationale": "string",',
    '  "profile": "operational|document|announcement",',
    '  "needsConfirmation": true,',
    '  "clarifyingQuestion": "string optional",',
    '  "contextNotes": ["optional notes"],',
    '  "actions": []',
    "}",
    "",
    "Action object rules:",
    '- Every action must have "id", "type", and "description".',
    "- Use target.id when the context already resolved a specific Notion object.",
    "- Use target.title or target.query only when no ID is available.",
    "- For create_page and rewrite_page_content, include draft.blocks with valid Notion block types.",
    "- For images, only use block type image with an external HTTPS URL.",
  ].join("\n");
}

function formatContext(context: DiscoveryContext): string {
  const lines: string[] = [];

  if (context.defaultParentPageId) {
    lines.push(`- defaultParentPageId: ${context.defaultParentPageId}`);
  }

  if (context.explicitIds.length > 0) {
    lines.push(`- explicitIds: ${context.explicitIds.join(", ")}`);
  }

  if (context.searchQueries.length > 0) {
    lines.push(`- searchQueries: ${context.searchQueries.join(" | ")}`);
  }

  if (context.searchResults.length > 0) {
    lines.push("- searchResults:");
    for (const result of context.searchResults) {
      lines.push(`  - [${result.kind}] ${result.title} (${result.id})`);
    }
  }

  return lines.length > 0 ? lines.join("\n") : "- none";
}

function extractAssistantContent(payload: Record<string, unknown>): string {
  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("LLM response did not contain choices.");
  }

  const firstChoice = choices[0];
  if (!firstChoice || typeof firstChoice !== "object") {
    throw new Error("LLM response choice was malformed.");
  }

  const message = (firstChoice as Record<string, unknown>).message;
  if (!message || typeof message !== "object") {
    throw new Error("LLM response message was missing.");
  }

  const content = (message as Record<string, unknown>).content;
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    const joined = content
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const typedItem = item as Record<string, unknown>;
        return typeof typedItem.text === "string" ? typedItem.text : "";
      })
      .join("");
    if (joined) return joined;
  }

  throw new Error("LLM response content was not text.");
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}
