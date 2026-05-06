import { Client } from "@notionhq/client";

import { markdownToSpans, normalizePageDraft } from "../formatting/editorial.js";
import type {
  BlockInput,
  CreateDatabaseAction,
  CreatePageAction,
  CreateRowAction,
  DiscoveryContext,
  GetDataSourceSchemaAction,
  GetPageAction,
  NotionConfig,
  NotionTargetKind,
  NotionTargetRef,
  PageContentDraft,
  QueryDataSourceAction,
  RewritePageContentAction,
  SearchPagesAction,
  SearchResult,
  UpdateDataSourceSchemaAction,
  UpdatePageMetadataAction,
  UpdateRowAction,
} from "../types.js";
import { extractNotionIds, normalizeNotionId } from "../utils/ids.js";

interface RequestOptions {
  path: string;
  method: "get" | "post" | "patch" | "delete";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
}

interface ListResponse<T> {
  results: T[];
  next_cursor?: string | null;
  has_more?: boolean;
}

export interface PageBundle {
  page: Record<string, unknown>;
  blocks: Array<Record<string, unknown>>;
}

export interface DatabaseBundle {
  database?: Record<string, unknown>;
  dataSource?: Record<string, unknown>;
}

export class AmbiguousTargetError extends Error {
  constructor(message: string, readonly candidates: SearchResult[]) {
    super(message);
    this.name = "AmbiguousTargetError";
  }
}

export class NotionService {
  private readonly client: Client;

  constructor(private readonly config: NotionConfig) {
    this.client = new Client({
      auth: config.apiKey,
      notionVersion: config.apiVersion,
    });
  }

  async validateConnection(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: "get",
      path: "/v1/users/me",
    });
  }

  async discoverContext(prompt: string): Promise<DiscoveryContext> {
    const explicitIds = extractNotionIds(prompt);
    const queries = extractSearchQueries(prompt);
    const searchResults: SearchResult[] = [];

    for (const query of queries.slice(0, 3)) {
      const results = await this.search(query, 5);
      searchResults.push(...results);
    }

    return {
      prompt,
      explicitIds,
      searchQueries: queries,
      searchResults: dedupeSearchResults(searchResults).slice(0, 10),
      defaultParentPageId: this.config.defaultParentPageId,
    };
  }

  async searchPages(action: SearchPagesAction): Promise<SearchResult[]> {
    return this.search(action.query, action.limit ?? 5, ["page"]);
  }

  async getPage(action: GetPageAction): Promise<PageBundle> {
    const targetId = await this.resolveTargetId(action.target, ["page", "row"]);
    const page = await this.request<Record<string, unknown>>({
      method: "get",
      path: `/v1/pages/${targetId}`,
    });
    const blocks = await this.listAll<Record<string, unknown>>(`/v1/blocks/${targetId}/children`);

    return { page, blocks };
  }

  async createPage(action: CreatePageAction): Promise<Record<string, unknown>> {
    const draft = normalizePageDraft(action.draft);
    const parent = await this.buildParent(action.parent);
    const body: Record<string, unknown> = {
      parent,
      properties: {
        title: richTextProperty(draft.title),
        ...(action.properties ?? {}),
      },
      icon: buildEmojiIcon(draft.iconEmoji),
      children: draft.blocks.map((block) => mapBlockToPayload(block)),
    };

    if (draft.coverUrl) {
      body.cover = buildExternalCover(draft.coverUrl);
    }

    return this.request<Record<string, unknown>>({
      method: "post",
      path: "/v1/pages",
      body,
    });
  }

  async rewritePageContent(action: RewritePageContentAction): Promise<Record<string, unknown>> {
    const pageId = await this.resolveTargetId(action.target, ["page", "row"]);
    const draft = normalizePageDraft(action.draft);

    if ((action.strategy ?? "replace_all") === "replace_all") {
      const blocks = await this.listAll<Record<string, unknown>>(`/v1/blocks/${pageId}/children`);
      for (const block of blocks) {
        const blockId = asString(block.id);
        if (blockId) {
          await this.request({
            method: "delete",
            path: `/v1/blocks/${blockId}`,
          });
        }
      }
    }

    await this.request({
      method: "patch",
      path: `/v1/blocks/${pageId}/children`,
      body: {
        children: draft.blocks.map((block) => mapBlockToPayload(block)),
      },
    });

    return this.request<Record<string, unknown>>({
      method: "get",
      path: `/v1/pages/${pageId}`,
    });
  }

  async updatePageMetadata(action: UpdatePageMetadataAction): Promise<Record<string, unknown>> {
    const pageId = await this.resolveTargetId(action.target, ["page", "row"]);
    const body: Record<string, unknown> = {};

    if (action.title) {
      body.properties = {
        ...(action.properties ?? {}),
        title: richTextProperty(action.title),
      };
    } else if (action.properties) {
      body.properties = action.properties;
    }

    if (action.iconEmoji) {
      body.icon = buildEmojiIcon(action.iconEmoji);
    }

    if (action.coverUrl) {
      body.cover = buildExternalCover(action.coverUrl);
    }

    return this.request<Record<string, unknown>>({
      method: "patch",
      path: `/v1/pages/${pageId}`,
      body,
    });
  }

  async setPageTrash(target: NotionTargetRef, inTrash: boolean): Promise<Record<string, unknown>> {
    const pageId = await this.resolveTargetId(target, ["page", "row"]);
    return this.request<Record<string, unknown>>({
      method: "patch",
      path: `/v1/pages/${pageId}`,
      body: {
        in_trash: inTrash,
      },
    });
  }

  async createDatabase(action: CreateDatabaseAction): Promise<Record<string, unknown>> {
    const parent = await this.buildParent(action.parent);
    const body: Record<string, unknown> = {
      parent,
      title: buildPlainRichTextArray(action.title),
      initial_data_source: {
        name: action.initialDataSource.name,
        properties: action.initialDataSource.properties,
      },
      icon: buildEmojiIcon(action.iconEmoji),
    };

    if (action.databaseDescription) {
      body.description = buildPlainRichTextArray(action.databaseDescription);
    }

    if (action.coverUrl) {
      body.cover = buildExternalCover(action.coverUrl);
    }

    return this.request<Record<string, unknown>>({
      method: "post",
      path: "/v1/databases",
      body,
    });
  }

  async getDataSourceSchema(action: GetDataSourceSchemaAction): Promise<DatabaseBundle> {
    const targetId = await this.resolveTargetId(action.target, ["database", "data_source"]);
    return this.inspectDatabase(targetId);
  }

  async updateDataSourceSchema(action: UpdateDataSourceSchemaAction): Promise<Record<string, unknown>> {
    const targetId = await this.resolveTargetId(action.target, ["data_source", "database"]);
    return this.request<Record<string, unknown>>({
      method: "patch",
      path: `/v1/data-sources/${targetId}`,
      body: action.changes,
    });
  }

  async queryDataSource(action: QueryDataSourceAction): Promise<Record<string, unknown>> {
    const targetId = await this.resolveTargetId(action.target, ["data_source", "database"]);
    return this.request<Record<string, unknown>>({
      method: "post",
      path: `/v1/data-sources/${targetId}/query`,
      body: {
        filter: action.filter,
        sorts: action.sorts,
        page_size: action.pageSize ?? 10,
      },
    });
  }

  async createRow(action: CreateRowAction): Promise<Record<string, unknown>> {
    const targetId = await this.resolveTargetId(action.target, ["data_source", "database"]);
    const draft = action.draft ? normalizePageDraft(action.draft) : undefined;
    return this.request<Record<string, unknown>>({
      method: "post",
      path: "/v1/pages",
      body: {
        parent: {
          data_source_id: targetId,
        },
        properties: action.properties,
        icon: draft?.iconEmoji ? buildEmojiIcon(draft.iconEmoji) : undefined,
        cover: draft?.coverUrl ? buildExternalCover(draft.coverUrl) : undefined,
        children: draft?.blocks.map((block) => mapBlockToPayload(block)),
      },
    });
  }

  async updateRow(action: UpdateRowAction): Promise<Record<string, unknown>> {
    const rowId = await this.resolveTargetId(action.target, ["row", "page"]);
    const draft = action.draft ? normalizePageDraft(action.draft) : undefined;
    const body: Record<string, unknown> = {
      properties: action.properties,
    };

    if (draft?.iconEmoji) {
      body.icon = buildEmojiIcon(draft.iconEmoji);
    }

    if (draft?.coverUrl) {
      body.cover = buildExternalCover(draft.coverUrl);
    }

    const updated = await this.request<Record<string, unknown>>({
      method: "patch",
      path: `/v1/pages/${rowId}`,
      body,
    });

    if (draft) {
      await this.rewritePageContent({
        id: action.id,
        type: "rewrite_page_content",
        description: action.description,
        target: { kind: "row", id: rowId },
        draft,
        strategy: "replace_all",
      });
    }

    return updated;
  }

  async trashRow(target: NotionTargetRef): Promise<Record<string, unknown>> {
    return this.setPageTrash(target, true);
  }

  async inspectPage(pageIdOrUrl: string): Promise<PageBundle> {
    const pageId = normalizeIncomingId(pageIdOrUrl);
    return this.getPage({
      id: `inspect-page-${pageId}`,
      type: "get_page",
      description: "Inspect a page",
      target: {
        kind: "page",
        id: pageId,
      },
    });
  }

  async inspectDatabase(databaseIdOrUrl: string): Promise<DatabaseBundle> {
    const normalizedId = normalizeIncomingId(databaseIdOrUrl);

    try {
      const database = await this.request<Record<string, unknown>>({
        method: "get",
        path: `/v1/databases/${normalizedId}`,
      });

      const dataSourceId = firstDataSourceId(database);
      const dataSource = dataSourceId
        ? await this.request<Record<string, unknown>>({
            method: "get",
            path: `/v1/data-sources/${dataSourceId}`,
          })
        : undefined;

      return { database, dataSource: dataSource ?? undefined };
    } catch {
      const dataSource = await this.request<Record<string, unknown>>({
        method: "get",
        path: `/v1/data-sources/${normalizedId}`,
      });
      return { dataSource };
    }
  }

  private async search(
    query: string,
    limit = 5,
    allowedKinds: NotionTargetKind[] = ["page", "database", "data_source", "row"],
  ): Promise<SearchResult[]> {
    const response = await this.request<ListResponse<Record<string, unknown>>>({
      method: "post",
      path: "/v1/search",
      body: {
        query,
        page_size: limit,
      },
    });

    return response.results
      .map(mapSearchEntity)
      .filter((result): result is SearchResult => Boolean(result))
      .filter((result) => allowedKinds.includes(result.kind))
      .slice(0, limit);
  }

  private async resolveTargetId(target: NotionTargetRef, allowedKinds: NotionTargetKind[]): Promise<string> {
    if (target.id) {
      return normalizeIncomingId(target.id);
    }

    if (target.url) {
      return normalizeIncomingId(target.url);
    }

    const query = target.title ?? target.query;
    if (!query) {
      throw new Error(`Target resolution failed for ${target.kind}: missing id, url, title, or query.`);
    }

    const candidates = await this.search(query, 5, allowedKinds);
    if (candidates.length === 0) {
      throw new Error(`No ${allowedKinds.join("/")} result found for "${query}".`);
    }

    if (candidates.length > 1) {
      throw new AmbiguousTargetError(`Multiple targets matched "${query}".`, candidates);
    }

    const [candidate] = candidates;
    if (!candidate) {
      throw new Error(`No ${allowedKinds.join("/")} result found for "${query}".`);
    }

    return candidate.id;
  }

  private async buildParent(parent: NotionTargetRef): Promise<Record<string, string>> {
    if (parent.kind === "data_source" && (parent.id ?? parent.dataSourceId)) {
      return { data_source_id: normalizeIncomingId(parent.id ?? parent.dataSourceId ?? "") };
    }

    const pageId = parent.id ?? parent.parentPageId ?? this.config.defaultParentPageId;
    if (!pageId) {
      throw new Error("No parent page ID available. Set NOTION_DEFAULT_PARENT_PAGE_ID or provide a parent target.");
    }

    return { page_id: normalizeIncomingId(pageId) };
  }

  private async request<T>({ path, method, body, query }: RequestOptions): Promise<T> {
    const anyClient = this.client as unknown as {
      request: (input: {
        path: string;
        method: string;
        body?: unknown;
        query?: Record<string, string | number | undefined>;
      }) => Promise<T>;
    };

    return anyClient.request({
      path,
      method,
      body,
      query,
    });
  }

  private async listAll<T extends Record<string, unknown>>(path: string): Promise<T[]> {
    const results: T[] = [];
    let cursor: string | undefined;

    do {
      const response = await this.request<ListResponse<T>>({
        method: "get",
        path,
        query: {
          page_size: 100,
          start_cursor: cursor,
        },
      });

      results.push(...response.results);
      cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
    } while (cursor);

    return results;
  }
}

function extractSearchQueries(prompt: string): string[] {
  const matches = [...prompt.matchAll(/\b(?:page|database|data source|row)\s+["']?([^,"'.!?]+)["']?/gi)]
    .map((match) => match[1]?.trim())
    .filter((value): value is string => Boolean(value));

  const idsRemoved = prompt.replace(/[0-9a-f-]{32,36}/gi, " ").trim();
  const compactFallback = idsRemoved.length > 8 ? idsRemoved.slice(0, 120) : undefined;

  const queries = [...matches];
  if (queries.length === 0 && compactFallback) {
    queries.push(compactFallback);
  }

  return [...new Set(queries)].slice(0, 3);
}

function mapSearchEntity(entity: Record<string, unknown>): SearchResult | null {
  const objectType = asString(entity.object);
  if (!objectType) return null;

  const kind = mapObjectToKind(objectType);
  if (!kind) return null;

  return {
    id: normalizeIncomingId(asString(entity.id) ?? ""),
    kind,
    title: extractTitle(entity) || `Untitled ${kind}`,
    url: asString(entity.url),
  };
}

function mapObjectToKind(value: string): NotionTargetKind | null {
  switch (value) {
    case "page":
      return "page";
    case "database":
      return "database";
    case "data_source":
      return "data_source";
    case "block":
      return "block";
    default:
      return null;
  }
}

function extractTitle(entity: Record<string, unknown>): string {
  const titleArray = tryArray(entity.title);
  if (titleArray) return richTextToPlain(titleArray);

  const nameArray = tryArray(entity.name);
  if (nameArray) return richTextToPlain(nameArray);

  const properties = entity.properties;
  if (properties && typeof properties === "object") {
    for (const value of Object.values(properties as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const typedValue = value as Record<string, unknown>;
      if (typedValue.type === "title" && Array.isArray(typedValue.title)) {
        return richTextToPlain(typedValue.title as Array<Record<string, unknown>>);
      }
    }
  }

  return "";
}

function richTextToPlain(values: Array<Record<string, unknown>>): string {
  return values.map((value) => asString(value.plain_text) ?? "").join("").trim();
}

function tryArray(value: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(value)) return null;
  return value as Array<Record<string, unknown>>;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function richTextProperty(text: string): Record<string, unknown> {
  return {
    title: buildPlainRichTextArray(text),
  };
}

function buildPlainRichTextArray(text: string): Array<Record<string, unknown>> {
  return markdownToSpans(text).map((span) => ({
    type: "text",
    text: {
      content: span.text,
      link: span.linkUrl ? { url: span.linkUrl } : null,
    },
    annotations: {
      bold: span.bold ?? false,
      italic: span.italic ?? false,
      strikethrough: span.strikethrough ?? false,
      underline: span.underline ?? false,
      code: span.code ?? false,
      color: span.color ?? "default",
    },
    plain_text: span.text,
    href: span.linkUrl ?? null,
  }));
}

function buildEmojiIcon(emoji: string | undefined): Record<string, unknown> | undefined {
  if (!emoji) return undefined;
  return {
    type: "emoji",
    emoji,
  };
}

function buildExternalCover(url: string): Record<string, unknown> {
  return {
    type: "external",
    external: {
      url,
    },
  };
}

function mapBlockToPayload(block: BlockInput): Record<string, unknown> {
  const children = block.children?.map((child) => mapBlockToPayload(child));
  const richText = block.spans ? block.spans : markdownToSpans(block.text ?? "");

  switch (block.type) {
    case "paragraph":
    case "heading_1":
    case "heading_2":
    case "heading_3":
    case "bulleted_list_item":
    case "numbered_list_item":
    case "quote":
    case "toggle":
      return {
        object: "block",
        type: block.type,
        [block.type]: {
          rich_text: buildPlainRichTextArrayFromSpans(richText),
          color: block.color ?? "default",
          children,
        },
      };
    case "to_do":
      return {
        object: "block",
        type: "to_do",
        to_do: {
          rich_text: buildPlainRichTextArrayFromSpans(richText),
          checked: block.checked ?? false,
          color: block.color ?? "default",
          children,
        },
      };
    case "callout":
      return {
        object: "block",
        type: "callout",
        callout: {
          rich_text: buildPlainRichTextArrayFromSpans(richText),
          icon: buildEmojiIcon(block.emoji ?? "📝"),
          color: block.color ?? "gray_background",
          children,
        },
      };
    case "divider":
      return {
        object: "block",
        type: "divider",
        divider: {},
      };
    case "image":
      return {
        object: "block",
        type: "image",
        image: {
          type: "external",
          external: {
            url: block.url,
          },
          caption: buildPlainRichTextArray(block.caption ?? ""),
        },
      };
    default:
      return {
        object: "block",
        type: "paragraph",
        paragraph: {
          rich_text: buildPlainRichTextArray(block.text ?? ""),
          color: "default",
        },
      };
  }
}

function buildPlainRichTextArrayFromSpans(spans: ReturnType<typeof markdownToSpans>): Array<Record<string, unknown>> {
  return spans.map((span) => ({
    type: "text",
    text: {
      content: span.text,
      link: span.linkUrl ? { url: span.linkUrl } : null,
    },
    annotations: {
      bold: span.bold ?? false,
      italic: span.italic ?? false,
      strikethrough: span.strikethrough ?? false,
      underline: span.underline ?? false,
      code: span.code ?? false,
      color: span.color ?? "default",
    },
    plain_text: span.text,
    href: span.linkUrl ?? null,
  }));
}

function normalizeIncomingId(input: string): string {
  const extracted = extractNotionIds(input)[0];
  return normalizeNotionId(extracted ?? input);
}

function dedupeSearchResults(results: SearchResult[]): SearchResult[] {
  const map = new Map<string, SearchResult>();
  for (const result of results) {
    map.set(result.id, result);
  }
  return [...map.values()];
}

function firstDataSourceId(database: Record<string, unknown>): string | undefined {
  const dataSources = database.data_sources;
  if (!Array.isArray(dataSources)) return undefined;
  const first = dataSources[0];
  if (!first || typeof first !== "object") return undefined;
  return asString((first as Record<string, unknown>).id);
}
