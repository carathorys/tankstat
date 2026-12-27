# Contributing

Thank you for considering a contribution. This page says how to get started, what a change needs, and how work is tracked here. The toolchain, the layout and the test layers are described in [Development](docs/development.md); the conventions of the code are in [CLAUDE.md](CLAUDE.md) and [`.claude/rules/`](.claude/rules/), written for coding agents; [AGENTS.md](AGENTS.md) says which parts apply to a contribution, with an agent or without one.

## Before you start

- **A bug**: open an [issue](https://github.com/carathorys/tankstat/issues/new/choose) with the steps, what you expected, the version (shown in the footer), how the app runs (the Docker image or a published build), the database provider and the sign-in mode. Remove secrets and personal data from logs before pasting them.
- **A feature or a change of behaviour**: open an issue or a [discussion](https://github.com/carathorys/tankstat/discussions) first, so the scope is agreed before the work. The app deliberately stays a fuel log (see *Scope* in [CLAUDE.md](CLAUDE.md#scope)): not every idea fits, and it is better to hear that before a pull request.
- **A question**: [Discussions](https://github.com/carathorys/tankstat/discussions), under Q&A.
- **A security problem**: not an issue, see [SECURITY.md](SECURITY.md).

Small fixes (a typo, a wrong link, a broken translation) need no issue: open the pull request.

## Setting up

[mise](https://mise.jdx.dev) installs the toolchain (Node LTS and .NET 10):

```sh
mise install && mise run install   # toolchain, npm ci, dotnet restore
mise run dev:api                   # API with hot reload on http://localhost:5080
mise run dev:web                   # Vite dev server, proxying to the API
mise run seed                      # test data into the dev:api database
mise run test                      # typecheck, lint, every test layer
mise run test:e2e                  # the real-browser tests (Playwright, Docker)
```

See [Development](docs/development.md) for the layout, running single tests, migrations, the seeder and CI.

## What a change needs

- **Tests in every layer the behaviour touches**: backend unit and integration tests, frontend unit and integration tests, and the API contract tests when the GraphQL schema changes. A new or changed user flow (something a person does across pages or dialogs) gets a real-browser test in `src/frontend/tankstat-react/e2e/`, at phone and desktop size.
- **Both languages**: every user-visible string goes through `t('...')`, with an English and a Hungarian entry (a test wants the same keys in both, none empty). If you cannot write Hungarian, put the English text under the same key in `hu.json` and list those keys in the pull request; the maintainer translates them.
- **Accessibility**: labelled controls, keyboard operation, 44 px touch targets, no information by colour alone; the axe tests in `src/frontend/tankstat-react/tests/app/Accessibility*.integration.test.tsx` cover new screens.
- **Migrations for every provider**: after changing an entity or its mapping, `mise run db:migration <Name>` writes the migration for SQLite, PostgreSQL and SQL Server at once; commit all three.
- **Generated GraphQL types committed**: after changing the schema or a `.graphql` document, `mise run codegen` and commit `schema.graphql` and the generated types.
- **Documentation**: a change that alters behaviour or a setting updates the matching file in [`docs/`](docs/) (and the README only when a feature's one-line summary changes). The CHANGELOG is written by the maintainer at release time: do not edit it.
- `mise run test` passes locally before the pull request is opened, or marked ready.

## Pull requests

- One topic per pull request, on a branch named `feature/<topic>` or `fix/<topic>`, off the current `main`.
- Keep it a draft while you are working on it; mark it ready when the checks above are done. The description says what changes and why, and links the issue.
- CI runs the whole suite, the real-browser tests against the published build, on a pull request that changes more than Markdown files; one of Markdown files only runs nothing. On your first pull request from a fork, nothing runs until the maintainer approves the workflows, so run `mise run test` yourself first. A pull request is merged by the maintainer after review.
- Commits are squashed or kept as they are at the maintainer's choice, so their messages need not be polished, but the pull request description should be.
- Your work is credited: once it is merged, your GitHub account is listed in [CONTRIBUTORS.md](CONTRIBUTORS.md) with the next release, and that release's notes thank you by name. The list is made from the history, so a co-author is credited too when the commit names them in a `Co-authored-by` line with their GitHub address (`<login>@users.noreply.github.com`).

## How work is tracked here

The maintainer runs part of the issue work through coding agents (Claude Code sessions, with the skills in [`.claude/skills/`](.claude/skills/)). Their labels are visible in the tracker and mean:

| Label | Meaning |
| --- | --- |
| `triaging` | An agent is analysing the issue right now. |
| `triaged` | The issue carries an analysis and a plan (the handoff comment), ready for anyone to pick up. |
| `in progress` | Someone is implementing it. Comment on the issue before starting on one of these. |
| `WIP` | The pull request is a draft and not ready to merge. |
| `reviewing` / `reviewed` | An agent is reviewing the pull request / has reviewed it. Its findings go to the maintainer and may still be open; they are on the pull request only when posted there, as comments. |
| `approved` / `changes requested` | The verdict of that review on a pull request of the maintainer's own account, which GitHub does not let the account approve: nothing required is left / something required is open. |
| `good first issue` / `help wanted` | Scoped work that is a good place to start, and work the maintainer would welcome help with. |

Pull requests by people are welcome and are reviewed by the maintainer. An automated review comment runs on pull requests from branches in this repository only, not on forks: a fork pull request gets the human review, and the maintainer can ask the bot by commenting `@claude` on it. The bot answers only people with write access (yours is not taken up) and can comment on a fork's pull request, never push to its branch. The skills and their labels are the maintainer's: leave the labels alone and say on the issue that you are on it. Whether you work with an agent or without one, the pull request is judged the same way.

## Good places to start

Issues labelled [`good first issue`](https://github.com/carathorys/tankstat/labels/good%20first%20issue) and [`help wanted`](https://github.com/carathorys/tankstat/labels/help%20wanted) are the ones picked out for it, when there are some. Work that is always welcome, labelled or not (open an issue first, as above):

- an import from another fuel-log app: a parser and its tests (see `src/backend/Tankstat.Application/Imports/` and [Importing](docs/importing.md));
- a third language: [Languages](docs/development.md#languages) says what it takes (a catalog, the language in `LANGUAGES`, the test told about it);
- Docker Compose and reverse-proxy examples for other setups;
- reports of what breaks on a database provider or a browser you use.
