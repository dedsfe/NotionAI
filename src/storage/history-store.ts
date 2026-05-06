import { DatabaseSync } from "node:sqlite";

import type { Action, ActionExecutionResult, ActionPlan, ExecutionReport } from "../types.js";

export class HistoryStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.bootstrap();
  }

  createRun(input: { command: string; prompt?: string; dryRun: boolean; applyRequested: boolean }): number {
    const statement = this.db.prepare(`
      INSERT INTO runs (command, prompt, dry_run, apply_requested, status)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = statement.run(
      input.command,
      input.prompt ?? null,
      input.dryRun ? 1 : 0,
      input.applyRequested ? 1 : 0,
      "started",
    ) as { lastInsertRowid: number | bigint };

    return Number(result.lastInsertRowid);
  }

  recordPlan(runId: number, plan: ActionPlan): void {
    this.db
      .prepare(`
        UPDATE runs
        SET plan_json = ?, status = ?
        WHERE id = ?
      `)
      .run(JSON.stringify(plan), "planned", runId);

    const insertAction = this.db.prepare(`
      INSERT INTO run_actions (run_id, action_id, action_type, description, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const action of plan.actions) {
      insertAction.run(runId, action.id, action.type, action.description, JSON.stringify(action));
    }
  }

  recordConfirmation(runId: number, confirmed: boolean, reason = "terminal-confirmation"): void {
    this.db
      .prepare(`
        INSERT INTO confirmations (run_id, confirmed, reason)
        VALUES (?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET confirmed = excluded.confirmed, reason = excluded.reason, confirmed_at = CURRENT_TIMESTAMP
      `)
      .run(runId, confirmed ? 1 : 0, reason);
  }

  recordActionResults(runId: number, results: ActionExecutionResult[]): void {
    const update = this.db.prepare(`
      UPDATE run_actions
      SET executed = ?, result_json = ?
      WHERE run_id = ? AND action_id = ?
    `);

    for (const result of results) {
      update.run(result.success ? 1 : 0, JSON.stringify(result), runId, result.actionId);
    }
  }

  recordCompleted(runId: number, report: ExecutionReport): void {
    this.db
      .prepare(`
        UPDATE runs
        SET status = ?, report_json = ?, error_text = NULL
        WHERE id = ?
      `)
      .run(report.errors.length > 0 ? "completed_with_errors" : "completed", JSON.stringify(report), runId);
  }

  recordError(runId: number, error: unknown): void {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);

    this.db
      .prepare(`
        UPDATE runs
        SET status = ?, error_text = ?
        WHERE id = ?
      `)
      .run("failed", message, runId);

    this.db.prepare(`INSERT INTO errors (run_id, message) VALUES (?, ?)`).run(runId, message);
  }

  close(): void {
    this.db.close();
  }

  private bootstrap(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command TEXT NOT NULL,
        prompt TEXT,
        dry_run INTEGER NOT NULL,
        apply_requested INTEGER NOT NULL,
        status TEXT NOT NULL,
        plan_json TEXT,
        report_json TEXT,
        error_text TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS run_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL,
        action_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        description TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        executed INTEGER NOT NULL DEFAULT 0,
        result_json TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(run_id) REFERENCES runs(id)
      );

      CREATE TABLE IF NOT EXISTS confirmations (
        run_id INTEGER PRIMARY KEY,
        confirmed INTEGER NOT NULL,
        reason TEXT NOT NULL,
        confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(run_id) REFERENCES runs(id)
      );

      CREATE TABLE IF NOT EXISTS errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(run_id) REFERENCES runs(id)
      );
    `);
  }
}

export function actionSummary(actions: Action[]): string {
  return actions.map((action) => `${action.type}:${action.id}`).join(", ");
}
