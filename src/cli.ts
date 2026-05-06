#!/usr/bin/env node
import { Command } from "commander";

import { ConfigurationError, getEnvironmentSnapshot, getMissingConfigKeys, loadAgentConfig } from "./config/index.js";

const program = new Command();

program
  .name("agent")
  .description("CLI-first Notion assistant with BYOK LLM planning.")
  .showHelpAfterError();

program
  .command("doctor")
  .description("Validate local environment and Notion access.")
  .option("--remote", "Also verify the Notion API connection with a live request", false)
  .action(async (options: { remote: boolean }) => {
    const env = getEnvironmentSnapshot();
    const missingForAsk = getMissingConfigKeys({ requireNotion: true, requireLLM: true });
    const config = loadAgentConfig({});

    console.log("Environment");
    console.log(`- Notion API version: ${env.NOTION_API_VERSION}`);
    console.log(`- Database path: ${config.databasePath}`);
    console.log(`- Default parent page: ${env.NOTION_DEFAULT_PARENT_PAGE_ID ?? "(not set)"}`);
    console.log(`- LLM base URL: ${env.LLM_BASE_URL ?? "(not set)"}`);
    console.log(`- LLM model: ${env.LLM_MODEL ?? "(not set)"}`);
    console.log(`- Notion key present: ${env.NOTION_API_KEY ? "yes" : "no"}`);
    console.log(`- LLM key present: ${env.LLM_API_KEY ? "yes" : "no"}`);

    console.log("Readiness");
    console.log(
      `- Page creation: ${
        env.NOTION_DEFAULT_PARENT_PAGE_ID
          ? "ready with default parent"
          : "needs NOTION_DEFAULT_PARENT_PAGE_ID or an explicit parent in the prompt"
      }`,
    );
    console.log(
      `- Smoke test: ${
        env.NOTION_DEFAULT_PARENT_PAGE_ID ? "ready once live Notion access works" : "blocked until NOTION_DEFAULT_PARENT_PAGE_ID is set"
      }`,
    );

    console.log("Notion");
    if (!env.NOTION_API_KEY) {
      console.log("- NOTION_API_KEY is missing");
    } else if (!options.remote) {
      console.log("- Live API check skipped. Run `npm run doctor -- --remote` to verify the token.");
    } else {
      const { NotionService } = await import("./notion/service.js");
      const notion = new NotionService(config.notion);
      const me = await notion.validateConnection();
      console.log(`- Connected as: ${String(me.name ?? me.id ?? "unknown user")}`);
    }

    console.log("Ask readiness");
    if (missingForAsk.length === 0) {
      console.log("- Ready");
    } else {
      console.log(`- Missing keys: ${missingForAsk.join(", ")}`);
    }
  });

program
  .command("ask")
  .description("Plan actions from a natural-language prompt.")
  .argument("<prompt...>", "Prompt to send to the assistant")
  .option("--apply", "Execute the planned actions after terminal confirmation", false)
  .action(async (promptParts: string[], options: { apply: boolean }) => {
    const prompt = promptParts.join(" ").trim();
    const config = loadAgentConfig({ requireNotion: true, requireLLM: true });
    const { AgentOrchestrator } = await import("./orchestration/agent.js");
    const { renderExecutionReport } = await import("./orchestration/previews.js");
    const orchestrator = new AgentOrchestrator(config);

    try {
      const report = await orchestrator.runPrompt(prompt, { apply: options.apply });
      console.log(renderExecutionReport(report));
    } finally {
      orchestrator.close();
    }
  });

const inspect = program.command("inspect").description("Inspect Notion entities.");

inspect
  .command("page")
  .description("Inspect a Notion page and its top-level blocks.")
  .argument("<id-or-url>", "Notion page ID or URL")
  .action(async (idOrUrl: string) => {
    const config = loadAgentConfig({ requireNotion: true });
    const { NotionService } = await import("./notion/service.js");
    const notion = new NotionService(config.notion);

    const result = await notion.inspectPage(idOrUrl);
    console.log(JSON.stringify(result, null, 2));
  });

inspect
  .command("database")
  .description("Inspect a Notion database or data source.")
  .argument("<id-or-url>", "Notion database or data source ID or URL")
  .action(async (idOrUrl: string) => {
    const config = loadAgentConfig({ requireNotion: true });
    const { NotionService } = await import("./notion/service.js");
    const notion = new NotionService(config.notion);

    const result = await notion.inspectDatabase(idOrUrl);
    console.log(JSON.stringify(result, null, 2));
  });

program
  .command("smoke")
  .description("Run a controlled smoke test against a sandbox parent page.")
  .option("--apply", "Create smoke-test artifacts after confirmation", false)
  .action(async (options: { apply: boolean }) => {
    const config = loadAgentConfig({ requireNotion: true });
    if (!config.notion.defaultParentPageId) {
      throw new ConfigurationError("NOTION_DEFAULT_PARENT_PAGE_ID is required for smoke tests.", [
        "NOTION_DEFAULT_PARENT_PAGE_ID",
      ]);
    }

    const { AgentOrchestrator } = await import("./orchestration/agent.js");
    const { renderExecutionReport } = await import("./orchestration/previews.js");
    const orchestrator = new AgentOrchestrator(config);
    try {
      const report = await orchestrator.runSmoke(options.apply);
      console.log(renderExecutionReport(report));
    } finally {
      orchestrator.close();
    }
  });

main().catch((error: unknown) => {
  if (error instanceof ConfigurationError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  if (error instanceof Error) {
    console.error(`${error.name}: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  console.error(String(error));
  process.exitCode = 1;
});

async function main() {
  await program.parseAsync(process.argv);
}
