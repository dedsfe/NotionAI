import { normalizePageDraft } from "../formatting/editorial.js";
import { OpenAICompatiblePlanner } from "../llm/planner.js";
import { AmbiguousTargetError, NotionService } from "../notion/service.js";
import { HistoryStore } from "../storage/history-store.js";
import type {
  Action,
  ActionExecutionResult,
  ActionPlan,
  AgentConfig,
  ExecutionReport,
} from "../types.js";
import { isMutatingAction } from "../types.js";
import { confirmPrompt } from "../utils/prompt.js";
import { buildActionPreviews } from "./previews.js";

export interface RunPromptOptions {
  apply: boolean;
}

export interface AgentDependencies {
  store?: HistoryStore;
  notion?: AgentNotionApi;
  planner?: AgentPlanner;
  confirm?: (message: string) => Promise<boolean>;
}

type AgentNotionApi = Pick<
  NotionService,
  | "discoverContext"
  | "searchPages"
  | "getPage"
  | "createPage"
  | "rewritePageContent"
  | "updatePageMetadata"
  | "setPageTrash"
  | "createDatabase"
  | "getDataSourceSchema"
  | "updateDataSourceSchema"
  | "queryDataSource"
  | "createRow"
  | "updateRow"
  | "trashRow"
  | "inspectPage"
  | "inspectDatabase"
>;

type AgentPlanner = Pick<OpenAICompatiblePlanner, "plan">;

export class AgentOrchestrator {
  private readonly store: HistoryStore;
  private readonly notion: AgentNotionApi;
  private readonly planner: AgentPlanner;
  private readonly confirm: (message: string) => Promise<boolean>;
  private readonly ownsStore: boolean;

  constructor(private readonly config: AgentConfig, dependencies: AgentDependencies = {}) {
    this.ownsStore = !dependencies.store;
    this.store = dependencies.store ?? new HistoryStore(config.databasePath);
    this.notion = dependencies.notion ?? new NotionService(config.notion);
    this.planner = dependencies.planner ?? new OpenAICompatiblePlanner(config.llm);
    this.confirm = dependencies.confirm ?? confirmPrompt;
  }

  async runPrompt(prompt: string, options: RunPromptOptions): Promise<ExecutionReport> {
    const runId = this.store.createRun({
      command: "ask",
      prompt,
      dryRun: !options.apply,
      applyRequested: options.apply,
    });

    try {
      const context = await this.notion.discoverContext(prompt);
      const plan = await this.planner.plan({ prompt, context });
      this.store.recordPlan(runId, plan);

      const previews = buildActionPreviews(plan.actions);
      if (plan.clarifyingQuestion) {
        const report = buildPreviewOnlyReport(prompt, plan, previews, plan.clarifyingQuestion);
        this.store.recordCompleted(runId, report);
        return report;
      }

      if (!options.apply) {
        const report = buildPreviewOnlyReport(prompt, plan, previews);
        this.store.recordCompleted(runId, report);
        return report;
      }

      const mutating = plan.actions.some(isMutatingAction);
      let confirmed = true;

      if (mutating) {
        confirmed = await this.confirm("This plan will write to Notion. Proceed?");
        this.store.recordConfirmation(runId, confirmed);
      }

      if (!confirmed) {
        const report = {
          prompt,
          dryRun: true,
          confirmed: false,
          previews,
          executed: [],
          errors: [],
        } satisfies ExecutionReport;
        this.store.recordCompleted(runId, report);
        return report;
      }

      const report = await this.executePlan(prompt, plan, previews, true);
      this.store.recordActionResults(runId, report.executed);
      this.store.recordCompleted(runId, report);
      return report;
    } catch (error) {
      this.store.recordError(runId, error);
      throw error;
    }
  }

  async inspectPage(pageIdOrUrl: string) {
    return this.notion.inspectPage(pageIdOrUrl);
  }

  async inspectDatabase(databaseIdOrUrl: string) {
    return this.notion.inspectDatabase(databaseIdOrUrl);
  }

  async runSmoke(apply: boolean): Promise<ExecutionReport> {
    const prompt = "Smoke test the Notion integration by creating a simple verification page and a small database.";
    const runId = this.store.createRun({
      command: "smoke",
      prompt,
      dryRun: !apply,
      applyRequested: apply,
    });

    const plan: ActionPlan = {
      intent: "Run a controlled Notion smoke test",
      rationale: "Validate page creation, editorial formatting, database creation, schema creation, and row insertion.",
      profile: "document",
      needsConfirmation: true,
      actions: [
        {
          id: "smoke-page",
          type: "create_page",
          description: "Create a smoke-test page under the default parent page.",
          requiresConfirmation: true,
          parent: {
            kind: "page",
            parentPageId: this.config.notion.defaultParentPageId,
          },
          draft: normalizePageDraft({
            title: `Smoke Test ${new Date().toISOString()}`,
            summary: "Verification artifact created by NotionAI smoke test.",
            profile: "document",
            iconEmoji: "🧪",
            blocks: [
              { type: "heading_2", text: "Verification" },
              { type: "paragraph", text: "This page validates that create_page is working end-to-end." },
            ],
          }),
        },
        {
          id: "smoke-database",
          type: "create_database",
          description: "Create a small smoke-test database under the default parent page.",
          requiresConfirmation: true,
          parent: {
            kind: "page",
            parentPageId: this.config.notion.defaultParentPageId,
          },
          title: `Smoke Database ${new Date().toISOString()}`,
          databaseDescription: "Temporary database used to validate create_database.",
          iconEmoji: "🧪",
          initialDataSource: {
            name: "Smoke Data",
            properties: {
              Name: {
                title: {},
              },
              Status: {
                select: {
                  options: [{ name: "Active", color: "green" }],
                },
              },
            },
          },
        },
      ],
    };

    const previews = buildActionPreviews(plan.actions);
    this.store.recordPlan(runId, plan);

    if (!apply) {
      const report = buildPreviewOnlyReport(prompt, plan, previews);
      this.store.recordCompleted(runId, report);
      return report;
    }

    const confirmed = await this.confirm("Smoke test will create artifacts in Notion. Proceed?");
    this.store.recordConfirmation(runId, confirmed, "smoke-confirmation");

    if (!confirmed) {
      const report = {
        prompt,
        dryRun: true,
        confirmed: false,
        previews,
        executed: [],
        errors: [],
      } satisfies ExecutionReport;
      this.store.recordCompleted(runId, report);
      return report;
    }

    const report = await this.executePlan(prompt, plan, previews, true);
    this.store.recordActionResults(runId, report.executed);
    this.store.recordCompleted(runId, report);
    return report;
  }

  close(): void {
    if (this.ownsStore) {
      this.store.close();
    }
  }

  private async executePlan(
    prompt: string,
    plan: ActionPlan,
    previews: ReturnType<typeof buildActionPreviews>,
    confirmed: boolean,
  ): Promise<ExecutionReport> {
    const executed: ActionExecutionResult[] = [];
    const errors: string[] = [];

    for (const action of plan.actions) {
      try {
        executed.push(await this.executeAction(action));
      } catch (error) {
        const message = formatExecutionError(error);
        errors.push(`${action.id}: ${message}`);
        executed.push({
          actionId: action.id,
          type: action.type,
          success: false,
          summary: `Failed to ${action.description}`,
          details: [message],
        });
      }
    }

    return {
      prompt,
      dryRun: false,
      confirmed,
      previews,
      executed,
      errors,
    };
  }

  private async executeAction(action: Action): Promise<ActionExecutionResult> {
    switch (action.type) {
      case "search_pages": {
        const results = await this.notion.searchPages(action);
        return {
          actionId: action.id,
          type: action.type,
          success: true,
          summary: `Searched Notion for "${action.query}"`,
          details: results.map((result) => `[${result.kind}] ${result.title} (${result.id})`),
          raw: results,
        };
      }
      case "get_page": {
        const result = await this.notion.getPage(action);
        return {
          actionId: action.id,
          type: action.type,
          success: true,
          targetId: asString(result.page.id),
          targetUrl: asString(result.page.url),
          summary: `Read page ${extractTitle(result.page) || asString(result.page.id) || ""}`.trim(),
          details: [`blocks: ${result.blocks.length}`],
          raw: result,
        };
      }
      case "create_page": {
        const result = await this.notion.createPage(action);
        return makeWriteResult(action, result, `Created page ${extractTitle(result) || action.draft.title}`);
      }
      case "rewrite_page_content": {
        const result = await this.notion.rewritePageContent(action);
        return makeWriteResult(action, result, `Rewrote page content for ${extractTitle(result) || action.target.id || "target page"}`);
      }
      case "update_page_metadata": {
        const result = await this.notion.updatePageMetadata(action);
        return makeWriteResult(action, result, `Updated page metadata for ${extractTitle(result) || action.target.id || "target page"}`);
      }
      case "trash_page": {
        const result = await this.notion.setPageTrash(action.target, true);
        return makeWriteResult(action, result, `Moved page to trash`);
      }
      case "restore_page": {
        const result = await this.notion.setPageTrash(action.target, false);
        return makeWriteResult(action, result, `Restored page`);
      }
      case "create_database": {
        const result = await this.notion.createDatabase(action);
        return makeWriteResult(action, result, `Created database ${action.title}`);
      }
      case "get_data_source_schema": {
        const result = await this.notion.getDataSourceSchema(action);
        const properties = extractSchemaKeys(result.dataSource ?? result.database);
        return {
          actionId: action.id,
          type: action.type,
          success: true,
          targetId: asString(result.dataSource?.id ?? result.database?.id),
          summary: `Read database schema`,
          details: properties.length > 0 ? [`properties: ${properties.join(", ")}`] : [],
          raw: result,
        };
      }
      case "update_data_source_schema": {
        const result = await this.notion.updateDataSourceSchema(action);
        return makeWriteResult(action, result, `Updated database schema`);
      }
      case "query_data_source": {
        const result = await this.notion.queryDataSource(action);
        const rowCount = Array.isArray(result.results) ? result.results.length : 0;
        return {
          actionId: action.id,
          type: action.type,
          success: true,
          summary: `Queried database`,
          details: [`rows returned: ${rowCount}`],
          raw: result,
        };
      }
      case "create_row": {
        const result = await this.notion.createRow(action);
        return makeWriteResult(action, result, `Created database row`);
      }
      case "update_row": {
        const result = await this.notion.updateRow(action);
        return makeWriteResult(action, result, `Updated database row`);
      }
      case "trash_row": {
        const result = await this.notion.trashRow(action.target);
        return makeWriteResult(action, result, `Moved database row to trash`);
      }
    }
  }
}

function buildPreviewOnlyReport(
  prompt: string,
  plan: ActionPlan,
  previews: ReturnType<typeof buildActionPreviews>,
  clarifyingQuestion?: string,
): ExecutionReport {
  return {
    prompt,
    dryRun: true,
    confirmed: false,
    clarifyingQuestion,
    previews,
    executed: [],
    errors: [],
  };
}

function makeWriteResult(action: Action, result: Record<string, unknown>, summary: string): ActionExecutionResult {
  const details: string[] = [];
  const title = extractTitle(result);
  if (title) details.push(`title: ${title}`);
  const icon = extractEmoji(result);
  if (icon) details.push(`icon: ${icon}`);
  const properties = extractSchemaKeys(result);
  if (properties.length > 0 && ["create_database", "update_data_source_schema"].includes(action.type)) {
    details.push(`properties: ${properties.join(", ")}`);
  }

  return {
    actionId: action.id,
    type: action.type,
    success: true,
    targetId: asString(result.id),
    targetUrl: asString(result.url),
    summary,
    details,
    raw: result,
  };
}

function extractTitle(entity: Record<string, unknown>): string {
  const title = entity.title;
  if (Array.isArray(title)) {
    return title.map((item) => asString((item as Record<string, unknown>).plain_text) ?? "").join("").trim();
  }

  const properties = entity.properties;
  if (properties && typeof properties === "object") {
    for (const value of Object.values(properties as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      if (record.type === "title" && Array.isArray(record.title)) {
        return record.title.map((item) => asString((item as Record<string, unknown>).plain_text) ?? "").join("").trim();
      }
    }
  }

  return "";
}

function extractEmoji(entity: Record<string, unknown>): string | undefined {
  const icon = entity.icon;
  if (!icon || typeof icon !== "object") return undefined;
  return asString((icon as Record<string, unknown>).emoji);
}

function extractSchemaKeys(entity: Record<string, unknown> | undefined): string[] {
  if (!entity) return [];
  const properties = entity.properties;
  if (!properties || typeof properties !== "object") return [];
  return Object.keys(properties as Record<string, unknown>);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function formatExecutionError(error: unknown): string {
  if (error instanceof AmbiguousTargetError) {
    const candidates = error.candidates.map((candidate) => `${candidate.title} (${candidate.id})`).join(", ");
    return `${error.message} Candidates: ${candidates}`;
  }

  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  return String(error);
}
