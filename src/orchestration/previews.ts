import type {
  Action,
  ActionExecutionResult,
  ActionPreview,
  CreateDatabaseAction,
  CreatePageAction,
  ExecutionReport,
  PageContentDraft,
} from "../types.js";
import { isMutatingAction } from "../types.js";

export function buildActionPreviews(actions: Action[]): ActionPreview[] {
  return actions.map((action) => {
    const details: string[] = [];
    let title = action.description;
    let target: string | undefined;

    switch (action.type) {
      case "search_pages":
        title = `Search Notion for "${action.query}"`;
        details.push(`limit: ${action.limit ?? 5}`);
        break;
      case "get_page":
        title = `Read page`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        break;
      case "create_page":
        title = `Create page "${action.draft.title}"`;
        target = action.parent.id ?? action.parent.parentPageId ?? "default parent";
        details.push(...summarizeDraft(action.draft));
        break;
      case "rewrite_page_content":
        title = `Rewrite page content`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        details.push(`strategy: ${action.strategy ?? "replace_all"}`);
        details.push(...summarizeDraft(action.draft));
        break;
      case "update_page_metadata":
        title = `Update page metadata`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        if (action.title) details.push(`title: ${action.title}`);
        if (action.iconEmoji) details.push(`icon: ${action.iconEmoji}`);
        if (action.coverUrl) details.push(`cover: ${action.coverUrl}`);
        if (action.properties) details.push(`properties: ${Object.keys(action.properties).join(", ")}`);
        break;
      case "trash_page":
        title = `Move page to trash`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        break;
      case "restore_page":
        title = `Restore page`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        break;
      case "create_database":
        title = `Create database "${action.title}"`;
        target = action.parent.id ?? action.parent.parentPageId ?? "default parent";
        details.push(`data source: ${action.initialDataSource.name}`);
        details.push(`properties: ${Object.keys(action.initialDataSource.properties).join(", ")}`);
        if (action.iconEmoji) details.push(`icon: ${action.iconEmoji}`);
        if (action.databaseDescription) details.push(`description: ${action.databaseDescription}`);
        break;
      case "get_data_source_schema":
        title = `Read database schema`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        break;
      case "update_data_source_schema":
        title = `Update database schema`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        details.push(...(action.diffSummary ?? [`keys: ${Object.keys(action.changes).join(", ")}`]));
        break;
      case "query_data_source":
        title = action.queryDescription ? `Query database: ${action.queryDescription}` : "Query database";
        target = action.target.id ?? action.target.title ?? action.target.query;
        details.push(`page size: ${action.pageSize ?? 10}`);
        break;
      case "create_row":
        title = `Create database row`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        details.push(`properties: ${Object.keys(action.properties).join(", ")}`);
        if (action.draft) details.push(...summarizeDraft(action.draft));
        break;
      case "update_row":
        title = `Update database row`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        if (action.properties) details.push(`properties: ${Object.keys(action.properties).join(", ")}`);
        if (action.draft) details.push(...summarizeDraft(action.draft));
        break;
      case "trash_row":
        title = `Move database row to trash`;
        target = action.target.id ?? action.target.title ?? action.target.query;
        break;
    }

    return {
      actionId: action.id,
      type: action.type,
      title,
      target,
      summary: action.description,
      details,
      mutating: isMutatingAction(action),
    };
  });
}

export function renderPreview(previews: ActionPreview[]): string {
  if (previews.length === 0) {
    return "No actions planned.";
  }

  return previews
    .map((preview, index) => {
      const lines = [
        `${index + 1}. ${preview.title}`,
        `   type: ${preview.type}`,
        `   mode: ${preview.mutating ? "write" : "read"}`,
      ];

      if (preview.target) lines.push(`   target: ${preview.target}`);
      lines.push(`   summary: ${preview.summary}`);
      for (const detail of preview.details) {
        lines.push(`   - ${detail}`);
      }
      return lines.join("\n");
    })
    .join("\n");
}

export function renderExecutionReport(report: ExecutionReport): string {
  const lines: string[] = [];
  if (report.clarifyingQuestion) {
    lines.push(`Clarification needed: ${report.clarifyingQuestion}`);
  }

  if (report.previews.length > 0) {
    lines.push("Planned actions:");
    lines.push(renderPreview(report.previews));
  }

  if (report.executed.length > 0) {
    lines.push("Executed:");
    for (const result of report.executed) {
      lines.push(`- ${result.summary}`);
      for (const detail of result.details) {
        lines.push(`  ${detail}`);
      }
      if (result.targetUrl) {
        lines.push(`  link: ${result.targetUrl}`);
      }
    }
  }

  if (report.errors.length > 0) {
    lines.push("Errors:");
    for (const error of report.errors) {
      lines.push(`- ${error}`);
    }
  }

  if (report.executed.length === 0 && !report.clarifyingQuestion) {
    lines.push(report.confirmed ? "Nothing executed." : "Execution was not confirmed.");
  }

  return lines.join("\n");
}

export function summarizeActionResult(result: ActionExecutionResult): string {
  return `${result.type}:${result.actionId}:${result.success ? "ok" : "failed"}`;
}

function summarizeDraft(draft: PageContentDraft): string[] {
  const lines = [`profile: ${draft.profile}`, `blocks: ${draft.blocks.length}`];
  if (draft.iconEmoji) lines.push(`icon: ${draft.iconEmoji}`);
  if (draft.coverUrl) lines.push(`cover: ${draft.coverUrl}`);
  return lines;
}
