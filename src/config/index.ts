import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { config as loadDotEnv } from "dotenv";
import { z } from "zod";

import type { AgentConfig, LLMConfig, NotionConfig } from "../types.js";

loadDotEnv({ quiet: true, override: true });

const optionalNonEmptyString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}, z.string().min(1).optional());

const EnvSchema = z.object({
  NOTION_API_KEY: optionalNonEmptyString,
  NOTION_API_VERSION: z.string().min(1).default("2026-03-11"),
  NOTION_DEFAULT_PARENT_PAGE_ID: optionalNonEmptyString,
  LLM_BASE_URL: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
  }, z.string().url().optional()),
  LLM_API_KEY: optionalNonEmptyString,
  LLM_MODEL: optionalNonEmptyString,
  NOTIONAI_DB_PATH: z.string().min(1).default(".notionai/history.sqlite"),
});

export interface LoadConfigOptions {
  requireNotion?: boolean;
  requireLLM?: boolean;
}

export class ConfigurationError extends Error {
  constructor(message: string, readonly missingKeys: string[] = []) {
    super(message);
    this.name = "ConfigurationError";
  }
}

export function getEnvironmentSnapshot() {
  return EnvSchema.parse(process.env);
}

export function getMissingConfigKeys(options: LoadConfigOptions = {}): string[] {
  const env = getEnvironmentSnapshot();
  const missing: string[] = [];

  if (options.requireNotion && !env.NOTION_API_KEY) {
    missing.push("NOTION_API_KEY");
  }

  if (options.requireLLM) {
    if (!env.LLM_BASE_URL) missing.push("LLM_BASE_URL");
    if (!env.LLM_API_KEY) missing.push("LLM_API_KEY");
    if (!env.LLM_MODEL) missing.push("LLM_MODEL");
  }

  return missing;
}

export function loadAgentConfig(options: LoadConfigOptions = {}): AgentConfig {
  const env = getEnvironmentSnapshot();
  const missing = getMissingConfigKeys(options);

  if (missing.length > 0) {
    throw new ConfigurationError(`Missing required configuration keys: ${missing.join(", ")}`, missing);
  }

  const databasePath = resolve(env.NOTIONAI_DB_PATH);
  const databaseDir = dirname(databasePath);
  if (!existsSync(databaseDir)) {
    mkdirSync(databaseDir, { recursive: true });
  }

  const llm: LLMConfig = {
    baseUrl: env.LLM_BASE_URL ?? "https://api.openai.com/v1",
    apiKey: env.LLM_API_KEY ?? "",
    model: env.LLM_MODEL ?? "gpt-4.1-mini",
  };

  const notion: NotionConfig = {
    apiKey: env.NOTION_API_KEY ?? "",
    apiVersion: env.NOTION_API_VERSION,
    defaultParentPageId: env.NOTION_DEFAULT_PARENT_PAGE_ID,
  };

  return {
    llm,
    notion,
    databasePath,
  };
}
