# MyDev Workbench

An installable iPhone-friendly PWA for private AI-assisted coding workspaces. The app uses GitHub sign-in when configured, or a single-owner workspace access key, and streams responses from Anthropic or an OpenAI-compatible endpoint.

## Run locally

1. Copy `.env.example` to `.env.local` and set `DATABASE_URL`, `AUTH_SECRET`, `WORKSPACE_ACCESS_KEY`, and a base64 encoded 32-byte `APP_ENCRYPTION_KEY`.
2. Create a PostgreSQL database, then run `npm install` and `npm run db:push`.
3. Run `npm run dev` and open `http://localhost:3000`. Sign in using `WORKSPACE_ACCESS_KEY`, add an AI provider, create a project, and start a streamed chat.
4. For isolated environments, set `ENVIRONMENT_GATEWAY_URL` and `ENVIRONMENT_GATEWAY_TOKEN`, build the image from `gateway/workspace.Dockerfile`, and run `gateway/server.mjs` on your VPS behind TLS.

## What works

- GitHub OAuth sign-in (when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are configured) and an owner access key for single-user deployments.
- Project creation, provider management, encrypted API-key storage, streamed chat, and per-project environment provisioning through the VPS gateway.
- Installable PWA metadata and a service worker that caches recently opened pages.
- PostgreSQL schema for providers, projects, environments, connectors, runs, events, and approvals.

## Not yet wired

The interface does not yet clone repositories, run assistant-selected tools or shell commands, execute remote MCP calls, persist chat transcripts, or execute approved write actions. The gateway exposes an authenticated command primitive, but the application does not call it. Repository URLs are currently saved as project metadata; private repository access needs a GitHub App installation and short-lived installation tokens.

## Deployment requirements

A live deployment needs a persistent PostgreSQL database plus `DATABASE_URL`, `AUTH_SECRET`, `WORKSPACE_ACCESS_KEY`, and `APP_ENCRYPTION_KEY`. Environment provisioning also needs the VPS gateway URL and token. OAuth repository access additionally needs a GitHub OAuth/App configuration. Do not expose these values as `NEXT_PUBLIC_*` variables. Provider API keys are entered after signing in and are encrypted server-side before they reach Postgres.
