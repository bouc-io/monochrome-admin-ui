# monochrome-admin-ui

React/Vite admin portal for **admin-api-server** — platform operators manage LLM
providers & assignments, organizations, global/org instructions, and system config.

Part of the [bouc.io AI platform](../../../documentation/getting-started/README.md#ai-assistant-platform).

## Features

- Manage LLM providers and per-phase model assignments
- Manage organizations and global/org-level instructions
- Requires an admin-portal role (see `admin-api-server` roles)
- Sign-in through the platform's single sign-on. In the cluster the session lives in
  oauth2-proxy at the edge (`oauth2-proxy` provider): the UI runs no login of its own
  and holds no token at all. API calls carry only the HttpOnly session cookie; the
  gateway has oauth2-proxy swap it for the access token on the way to the backends.
  Who the user is comes from `/oauth2/userinfo` (username, email, roles as `groups`)
  and admin-api's `GET /v1/admin/me` (display name, org). `stub` is for
  local development only; any other value stops the UI at its login page
- Built with React, TypeScript, Vite, shadcn-ui, and Tailwind CSS

## Prerequisites

- Node.js 22.12+ and npm
- A running `admin-api-server` (see its README)

## Setup & Run

```sh
npm install
cp .env.example .env      # then edit values
npm run dev               # dev server at http://localhost:8080
```

## Build & Test

```sh
npm run build             # production build -> dist/
npm run build:dev         # dev-mode build
npm run preview           # preview the production build
npm run lint              # ESLint
npm run test              # Vitest
```

## Environment

All config is via `VITE_*` variables — see [`.env.example`](./.env.example) for the
full list (backend API URL, SSO server for the SSO page, identity-provider mode, dev tokens).

## Project structure

- `src/pages/` — top-level pages
- `src/components/` — UI components
- `src/context/` — auth / theme / language providers
- `src/hooks/` — custom hooks
- `src/lib/` — API utilities

## Quality Gates

```bash
npm run lint          # ESLint (flat config)
npm run lint:fix      # auto-fix what is mechanically fixable
npm run format:check  # prettier, check only
npm run format        # prettier, write
npm test              # vitest, unit tests only
npm run test:ci       # vitest + coverage, writes junit.xml and coverage/
```

CI runs `lint` and `unit-test` from the shared `bouc-io/ci-templates` project.

- **Lint uses a warning ratchet.** ESLint *errors* always fail the build. Warnings are
  capped by `max_warnings` in `.gitlab-ci.yml`, currently **58**. When you
  clean some up, lower the number. Never raise it, and never silence a rule repo-wide to
  get green.
- **Formatting is enforced.** `format:check` gates, using prettier defaults with no config
  file.
- **Two rules are ratchet warnings, not errors**, because shadcn/ui scaffolds them:
  `@typescript-eslint/no-explicit-any` and `@typescript-eslint/no-empty-object-type`.
  `no-require-imports` is switched off for root config files, since `tailwind.config.ts`
  loads its plugins with `require()`.

Two things to know before you ever run a bulk reformat here:

- **Prettier needs two passes.** It breaks some method chains across lines on the first
  pass and collapses them back on the second, so a single
  `npm run format` can leave `format:check` failing.
- **Prettier can wrap a statement out from under an `eslint-disable-next-line`.** That is
  why the suppressions in this repo use block `/* eslint-disable rule */ ... /* eslint-enable rule */`
  pairs, which survive re-wrapping. Keep them that way.

## License

[Elastic License 2.0](./LICENSE) — source-available; not OSI open source.
