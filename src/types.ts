import { z } from "zod";

export const editorialProfiles = ["operational", "document", "announcement"] as const;
export type EditorialProfile = (typeof editorialProfiles)[number];

export const notionTargetKinds = ["page", "block", "database", "data_source", "row"] as const;
export type NotionTargetKind = (typeof notionTargetKinds)[number];

export const actionTypes = [
  "search_pages",
  "get_page",
  "create_page",
  "rewrite_page_content",
  "update_page_metadata",
  "trash_page",
  "restore_page",
  "create_database",
  "get_data_source_schema",
  "update_data_source_schema",
  "query_data_source",
  "create_row",
  "update_row",
  "trash_row",
] as const;
export type ActionType = (typeof actionTypes)[number];

export const blockTypes = [
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "bulleted_list_item",
  "numbered_list_item",
  "to_do",
  "quote",
  "callout",
  "toggle",
  "divider",
  "image",
] as const;
export type BlockType = (typeof blockTypes)[number];

export const notionColors = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
  "gray_background",
  "brown_background",
  "orange_background",
  "yellow_background",
  "green_background",
  "blue_background",
  "purple_background",
  "pink_background",
  "red_background",
] as const;
export type NotionColor = (typeof notionColors)[number];

export interface LLMConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface NotionConfig {
  apiKey: string;
  apiVersion: string;
  defaultParentPageId?: string;
}

export interface AgentConfig {
  llm: LLMConfig;
  notion: NotionConfig;
  databasePath: string;
}

export interface TextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  code?: boolean;
  color?: NotionColor;
  linkUrl?: string;
}

export interface BlockInput {
  type: BlockType;
  text?: string;
  spans?: TextSpan[];
  color?: NotionColor;
  checked?: boolean;
  emoji?: string;
  url?: string;
  caption?: string;
  children?: BlockInput[];
}

export interface PageContentDraft {
  title: string;
  summary?: string;
  iconEmoji?: string;
  coverUrl?: string;
  profile: EditorialProfile;
  blocks: BlockInput[];
}

export interface NotionTargetRef {
  kind: NotionTargetKind;
  id?: string;
  title?: string;
  parentPageId?: string;
  dataSourceId?: string;
  query?: string;
  url?: string;
}

export interface SearchResult {
  id: string;
  kind: NotionTargetKind;
  title: string;
  url?: string;
}

export interface DiscoveryContext {
  prompt: string;
  explicitIds: string[];
  searchQueries: string[];
  searchResults: SearchResult[];
  defaultParentPageId?: string;
}

export interface DataSourceDraft {
  name: string;
  description?: string;
  properties: Record<string, unknown>;
}

export interface ActionBase {
  id: string;
  type: ActionType;
  description: string;
  requiresConfirmation?: boolean;
}

export interface ActionPreview {
  actionId: string;
  type: ActionType;
  title: string;
  target?: string;
  summary: string;
  details: string[];
  mutating: boolean;
}

export interface ActionExecutionResult {
  actionId: string;
  type: ActionType;
  success: boolean;
  targetId?: string;
  targetUrl?: string;
  summary: string;
  details: string[];
  raw?: unknown;
}

export interface ExecutionReport {
  prompt: string;
  dryRun: boolean;
  confirmed: boolean;
  clarifyingQuestion?: string;
  previews: ActionPreview[];
  executed: ActionExecutionResult[];
  errors: string[];
}

export interface CreatePageAction extends ActionBase {
  type: "create_page";
  parent: NotionTargetRef;
  draft: PageContentDraft;
  properties?: Record<string, unknown>;
}

export interface RewritePageContentAction extends ActionBase {
  type: "rewrite_page_content";
  target: NotionTargetRef;
  draft: PageContentDraft;
  strategy?: "replace_all" | "append";
}

export interface UpdatePageMetadataAction extends ActionBase {
  type: "update_page_metadata";
  target: NotionTargetRef;
  title?: string;
  iconEmoji?: string;
  coverUrl?: string;
  properties?: Record<string, unknown>;
}

export interface TrashPageAction extends ActionBase {
  type: "trash_page";
  target: NotionTargetRef;
}

export interface RestorePageAction extends ActionBase {
  type: "restore_page";
  target: NotionTargetRef;
}

export interface SearchPagesAction extends ActionBase {
  type: "search_pages";
  query: string;
  limit?: number;
}

export interface GetPageAction extends ActionBase {
  type: "get_page";
  target: NotionTargetRef;
}

export interface CreateDatabaseAction extends ActionBase {
  type: "create_database";
  parent: NotionTargetRef;
  title: string;
  databaseDescription?: string;
  iconEmoji?: string;
  coverUrl?: string;
  initialDataSource: DataSourceDraft;
}

export interface GetDataSourceSchemaAction extends ActionBase {
  type: "get_data_source_schema";
  target: NotionTargetRef;
}

export interface UpdateDataSourceSchemaAction extends ActionBase {
  type: "update_data_source_schema";
  target: NotionTargetRef;
  changes: Record<string, unknown>;
  diffSummary?: string[];
}

export interface QueryDataSourceAction extends ActionBase {
  type: "query_data_source";
  target: NotionTargetRef;
  queryDescription?: string;
  filter?: Record<string, unknown>;
  sorts?: Array<Record<string, unknown>>;
  pageSize?: number;
}

export interface CreateRowAction extends ActionBase {
  type: "create_row";
  target: NotionTargetRef;
  properties: Record<string, unknown>;
  draft?: PageContentDraft;
}

export interface UpdateRowAction extends ActionBase {
  type: "update_row";
  target: NotionTargetRef;
  properties?: Record<string, unknown>;
  draft?: PageContentDraft;
}

export interface TrashRowAction extends ActionBase {
  type: "trash_row";
  target: NotionTargetRef;
}

export type Action =
  | SearchPagesAction
  | GetPageAction
  | CreatePageAction
  | RewritePageContentAction
  | UpdatePageMetadataAction
  | TrashPageAction
  | RestorePageAction
  | CreateDatabaseAction
  | GetDataSourceSchemaAction
  | UpdateDataSourceSchemaAction
  | QueryDataSourceAction
  | CreateRowAction
  | UpdateRowAction
  | TrashRowAction;

export interface ActionPlan {
  intent: string;
  rationale: string;
  profile: EditorialProfile;
  needsConfirmation: boolean;
  clarifyingQuestion?: string;
  contextNotes?: string[];
  actions: Action[];
}

export const TextSpanSchema = z.object({
  text: z.string().min(1),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  strikethrough: z.boolean().optional(),
  underline: z.boolean().optional(),
  code: z.boolean().optional(),
  color: z.enum(notionColors).optional(),
  linkUrl: z.string().url().optional(),
});

export const BlockInputSchema: z.ZodType<BlockInput> = z.lazy(() =>
  z.object({
    type: z.enum(blockTypes),
    text: z.string().optional(),
    spans: z.array(TextSpanSchema).optional(),
    color: z.enum(notionColors).optional(),
    checked: z.boolean().optional(),
    emoji: z.string().optional(),
    url: z.string().url().optional(),
    caption: z.string().optional(),
    children: z.array(BlockInputSchema).optional(),
  }),
);

export const PageContentDraftSchema: z.ZodType<PageContentDraft> = z.object({
  title: z.string().min(1),
  summary: z.string().optional(),
  iconEmoji: z.string().optional(),
  coverUrl: z.string().url().optional(),
  profile: z.enum(editorialProfiles),
  blocks: z.array(BlockInputSchema).default([]),
});

export const NotionTargetRefSchema: z.ZodType<NotionTargetRef> = z.object({
  kind: z.enum(notionTargetKinds),
  id: z.string().optional(),
  title: z.string().optional(),
  parentPageId: z.string().optional(),
  dataSourceId: z.string().optional(),
  query: z.string().optional(),
  url: z.string().url().optional(),
});

export const DataSourceDraftSchema: z.ZodType<DataSourceDraft> = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  properties: z.record(z.string(), z.unknown()),
});

const ActionBaseSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  requiresConfirmation: z.boolean().optional(),
});

export const SearchPagesActionSchema = ActionBaseSchema.extend({
  type: z.literal("search_pages"),
  query: z.string().min(1),
  limit: z.number().int().min(1).max(20).optional(),
});

export const GetPageActionSchema = ActionBaseSchema.extend({
  type: z.literal("get_page"),
  target: NotionTargetRefSchema,
});

export const CreatePageActionSchema = ActionBaseSchema.extend({
  type: z.literal("create_page"),
  parent: NotionTargetRefSchema,
  draft: PageContentDraftSchema,
  properties: z.record(z.string(), z.unknown()).optional(),
});

export const RewritePageContentActionSchema = ActionBaseSchema.extend({
  type: z.literal("rewrite_page_content"),
  target: NotionTargetRefSchema,
  draft: PageContentDraftSchema,
  strategy: z.enum(["replace_all", "append"]).optional(),
});

export const UpdatePageMetadataActionSchema = ActionBaseSchema.extend({
  type: z.literal("update_page_metadata"),
  target: NotionTargetRefSchema,
  title: z.string().optional(),
  iconEmoji: z.string().optional(),
  coverUrl: z.string().url().optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export const TrashPageActionSchema = ActionBaseSchema.extend({
  type: z.literal("trash_page"),
  target: NotionTargetRefSchema,
});

export const RestorePageActionSchema = ActionBaseSchema.extend({
  type: z.literal("restore_page"),
  target: NotionTargetRefSchema,
});

export const CreateDatabaseActionSchema = ActionBaseSchema.extend({
  type: z.literal("create_database"),
  parent: NotionTargetRefSchema,
  title: z.string().min(1),
  databaseDescription: z.string().optional(),
  iconEmoji: z.string().optional(),
  coverUrl: z.string().url().optional(),
  initialDataSource: DataSourceDraftSchema,
});

export const GetDataSourceSchemaActionSchema = ActionBaseSchema.extend({
  type: z.literal("get_data_source_schema"),
  target: NotionTargetRefSchema,
});

export const UpdateDataSourceSchemaActionSchema = ActionBaseSchema.extend({
  type: z.literal("update_data_source_schema"),
  target: NotionTargetRefSchema,
  changes: z.record(z.string(), z.unknown()),
  diffSummary: z.array(z.string()).optional(),
});

export const QueryDataSourceActionSchema = ActionBaseSchema.extend({
  type: z.literal("query_data_source"),
  target: NotionTargetRefSchema,
  queryDescription: z.string().optional(),
  filter: z.record(z.string(), z.unknown()).optional(),
  sorts: z.array(z.record(z.string(), z.unknown())).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const CreateRowActionSchema = ActionBaseSchema.extend({
  type: z.literal("create_row"),
  target: NotionTargetRefSchema,
  properties: z.record(z.string(), z.unknown()),
  draft: PageContentDraftSchema.optional(),
});

export const UpdateRowActionSchema = ActionBaseSchema.extend({
  type: z.literal("update_row"),
  target: NotionTargetRefSchema,
  properties: z.record(z.string(), z.unknown()).optional(),
  draft: PageContentDraftSchema.optional(),
});

export const TrashRowActionSchema = ActionBaseSchema.extend({
  type: z.literal("trash_row"),
  target: NotionTargetRefSchema,
});

export const ActionSchema = z.discriminatedUnion("type", [
  SearchPagesActionSchema,
  GetPageActionSchema,
  CreatePageActionSchema,
  RewritePageContentActionSchema,
  UpdatePageMetadataActionSchema,
  TrashPageActionSchema,
  RestorePageActionSchema,
  CreateDatabaseActionSchema,
  GetDataSourceSchemaActionSchema,
  UpdateDataSourceSchemaActionSchema,
  QueryDataSourceActionSchema,
  CreateRowActionSchema,
  UpdateRowActionSchema,
  TrashRowActionSchema,
]);

export const ActionPlanSchema: z.ZodType<ActionPlan> = z.object({
  intent: z.string().min(1),
  rationale: z.string().min(1),
  profile: z.enum(editorialProfiles),
  needsConfirmation: z.boolean(),
  clarifyingQuestion: z.string().optional(),
  contextNotes: z.array(z.string()).optional(),
  actions: z.array(ActionSchema),
});

export function isMutatingAction(action: Action): boolean {
  return !["search_pages", "get_page", "get_data_source_schema", "query_data_source"].includes(action.type);
}
