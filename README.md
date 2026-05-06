# NotionAI

CLI-first bootstrap for a Notion assistant that uses a BYOK LLM to plan actions and a deterministic backend to execute CRUD against Notion pages and databases.

## What it does

- Plans actions from natural language with an OpenAI-compatible API.
- Applies editorial formatting defaults for page creation and rewrites.
- Uses dry-run by default and requires confirmation before any write.
- Stores local run history in SQLite.
- Supports `doctor`, `ask`, `inspect`, and `smoke` commands.

## Setup

1. Copy `.env.example` to `.env`.
2. Fill in your Notion and LLM credentials.
3. Install dependencies:

```bash
npm install
```

## Commands

```bash
npm run doctor
npm run agent -- ask "create a project brief page for May launch"
npm run agent -- ask "create a project brief page for May launch" --apply
npm run agent -- inspect page <page-id>
npm run agent -- inspect database <database-or-data-source-id>
npm run smoke
```

## Notes

- `ask` never writes unless `--apply` is passed and the confirmation prompt is accepted.
- In the terminal UX, the product still uses the word `database`, even though the Notion API now distinguishes `database` and `data source`.
- Images are only inserted from external URLs supplied in the prompt or plan.
