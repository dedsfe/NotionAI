import assert from "node:assert/strict";
import test from "node:test";

import { AgentOrchestrator } from "../src/orchestration/agent.js";
import { HistoryStore } from "../src/storage/history-store.js";
import type { ActionPlan } from "../src/types.js";
import { ActionPlanSchema } from "../src/types.js";
import { loadFixture, makeConfig, makeDiscoveryContext } from "./helpers.js";

test("dry-run does not execute mutating actions", async () => {
  const plan = ActionPlanSchema.parse(loadFixture<ActionPlan>("create-page-plan.json"));
  let createPageCalls = 0;
  const store = new HistoryStore(":memory:");

  const notion = {
    discoverContext: async () => makeDiscoveryContext("create launch brief"),
    createPage: async () => {
      createPageCalls += 1;
      return {};
    },
  };

  const planner = {
    plan: async () => plan,
  };

  const orchestrator = new AgentOrchestrator(makeConfig(), {
    store,
    notion: notion as never,
    planner: planner as never,
    confirm: async () => true,
  });

  try {
    const report = await orchestrator.runPrompt("create launch brief", { apply: false });
    assert.equal(report.dryRun, true);
    assert.equal(report.executed.length, 0);
    assert.equal(report.previews.length, 1);
    assert.equal(createPageCalls, 0);
  } finally {
    store.close();
  }
});

test("clarifying question returns without execution", async () => {
  const plan = ActionPlanSchema.parse(loadFixture<ActionPlan>("clarify-plan.json"));
  const store = new HistoryStore(":memory:");
  let writes = 0;

  const notion = {
    discoverContext: async () => makeDiscoveryContext("update roadmap"),
    createPage: async () => {
      writes += 1;
      return {};
    },
  };

  const planner = {
    plan: async () => plan,
  };

  const orchestrator = new AgentOrchestrator(makeConfig(), {
    store,
    notion: notion as never,
    planner: planner as never,
    confirm: async () => true,
  });

  try {
    const report = await orchestrator.runPrompt("update roadmap", { apply: true });
    assert.equal(report.executed.length, 0);
    assert.equal(report.clarifyingQuestion, "I found more than one roadmap page. Which one should I update?");
    assert.equal(writes, 0);
  } finally {
    store.close();
  }
});

test("execution report reflects actual writes", async () => {
  const plan = ActionPlanSchema.parse(loadFixture<ActionPlan>("create-page-plan.json"));
  const store = new HistoryStore(":memory:");
  let createPageCalls = 0;

  const notion = {
    discoverContext: async () => makeDiscoveryContext("create launch brief"),
    createPage: async () => {
      createPageCalls += 1;
      return {
        id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        url: "https://notion.so/launch-brief",
        icon: { emoji: "🚀" },
        properties: {
          title: {
            type: "title",
            title: [{ plain_text: "Launch Brief" }],
          },
        },
      };
    },
  };

  const planner = {
    plan: async () => plan,
  };

  const orchestrator = new AgentOrchestrator(makeConfig(), {
    store,
    notion: notion as never,
    planner: planner as never,
    confirm: async () => true,
  });

  try {
    const report = await orchestrator.runPrompt("create launch brief", { apply: true });
    assert.equal(createPageCalls, 1);
    assert.equal(report.executed.length, 1);
    assert.match(report.executed[0]?.summary ?? "", /Created page Launch Brief/);
    assert.equal(report.executed[0]?.targetUrl, "https://notion.so/launch-brief");
    assert.ok(report.executed[0]?.details.includes("icon: 🚀"));
  } finally {
    store.close();
  }
});
