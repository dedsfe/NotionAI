import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { AgentConfig, DiscoveryContext } from "../src/types.js";

export function loadFixture<T>(name: string): T {
  const path = resolve(process.cwd(), "tests", "fixtures", name);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function makeConfig(): AgentConfig {
  return {
    llm: {
      baseUrl: "https://example.com/v1",
      apiKey: "test-key",
      model: "test-model",
    },
    notion: {
      apiKey: "notion-test",
      apiVersion: "2026-03-11",
      defaultParentPageId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    },
    databasePath: ":memory:",
  };
}

export function makeDiscoveryContext(prompt = "test prompt"): DiscoveryContext {
  return {
    prompt,
    explicitIds: [],
    searchQueries: [],
    searchResults: [],
    defaultParentPageId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  };
}
