<img width="2800" height="560" alt="revorbit-hero-banner" src="https://github.com/user-attachments/assets/3448affd-d811-4197-a6f6-397670c4ca93" />


Revorbit is a GitHub App that automatically reviews pull requests with AI. When a developer opens or updates a pull request, Revorbit verifies the webhook, authenticates as the installed GitHub App, retrieves the changed files, sends the relevant code to an AI model, and posts review comments back to GitHub as inline comments — including a "Commit suggestion" for each fix.

> **Live App:** [revorbit.abhilov.me](https://revorbit.abhilov.me) · **Preview Video:** [Watch walkthrough on YouTube](https://youtu.be/7BaFNYbhNRQ)

## Preview

[![Revorbit Preview Video](https://img.youtube.com/vi/7BaFNYbhNRQ/maxresdefault.jpg)](https://youtu.be/7BaFNYbhNRQ)

*Click the preview above to watch the full demo on YouTube (`https://youtu.be/7BaFNYbhNRQ`).*

## How it works

1. A developer opens, updates or marks a pull request ready on a repository where Revorbit is installed.
2. GitHub sends a `pull_request` webhook to the Revorbit API.
3. The API verifies the webhook signature, claims the delivery id, upserts the repository, and enqueues a review job on Redis (BullMQ) carrying identifiers only.
4. A worker re-fetches the pull request and its changed files from GitHub, then sends the diff to the configured AI model.
5. The AI returns a summary plus findings, each with a category, severity, and a suggested fix.
6. Each finding is resolved to a real diff position; only those are posted as inline review comments, with the rest folded into the review body.
7. Results are persisted to the database and shown on the dashboard.
8. Developers can follow up on any PR by tagging `@revorbit <question>` in a review thread or PR comment for commit-aware replies, or `@revorbit fix <instructions>` to commit validated fixes directly onto the PR branch (when repository autonomy is `PROPOSE` or `AUTONOMOUS`).

## System design & architecture

### High-level component architecture

```mermaid
flowchart TB
  subgraph External["External Services"]
    User["Developer Browser"]
    GH["GitHub Platform (Webhooks, OAuth, REST API)"]
    LLM["OpenAI-Compatible AI Provider"]
    Resend["Resend Email Service"]
  end

  subgraph Apps["Applications (apps/)"]
    Web["apps/web - Next.js Dashboard (:3001)"]
    Api["apps/api - Hono REST & Webhook API (:3000)"]
    Worker["apps/worker - BullMQ Background Workers"]
  end

  subgraph Data["State & Messaging"]
    Postgres[("PostgreSQL (Prisma ORM)")]
    Redis[("Redis (Sessions, Rate Limits, BullMQ)")]
  end

  subgraph Packages["Shared Packages (packages/)"]
    PkgGithub["@revorbit/github (App Auth, HMAC Webhook, Diff Mapper)"]
    PkgAi["@revorbit/ai (Chunker, Prompts, JSON Parser, Path Guard)"]
    PkgQueue["@revorbit/queue (BullMQ Queues & Workers)"]
    PkgShared["@revorbit/shared (Autonomy Capabilities, Roles, Types)"]
    PkgDb["@revorbit/database (Prisma Client & Schema)"]
  end

  User -->|HTTPS / Session Cookie| Web
  User -->|GitHub OAuth / REST + Idempotency-Key| Api
  Web -->|REST API Calls| Api

  GH -->|Signed Webhooks HMAC-SHA256| Api
  Api -->|OAuth & Installation Lookup| GH
  Api -->|Password Reset Emails| Resend

  Api -->|Verify & Parse Webhooks| PkgGithub
  Api -->|Enqueue Identifiers Only| PkgQueue
  Api -->|Read / Write Domain Data| PkgDb

  Worker -->|Consume Jobs| PkgQueue
  Worker -->|Fetch PR Diffs, Context & Post Reviews| PkgGithub
  Worker -->|Run Chunks, Triage & Fix Generation| PkgAi
  Worker -->|Gate GitHub Writes| PkgShared
  Worker -->|Persist Findings & Status| PkgDb

  PkgQueue <-->|reviews & issues queues| Redis
  Api <-->|Sessions, OAuth State, Rate Limits| Redis
  PkgDb <--> Postgres
  PkgGithub <-->|Installation-Scoped Octokit| GH
  PkgAi <-->|Structured JSON Completions| LLM
```

### API security & middleware pipeline

Every HTTP request entering `apps/api` passes through an ordered middleware chain before reaching route handlers under `/api/v1`:

```mermaid
flowchart LR
  Req["Incoming Request"] --> ReqId["requestIdMiddleware"]
  ReqId --> SecHeaders["secureHeaders"]
  SecHeaders --> ReqLog["loggerMiddleware"]
  ReqLog --> BodyLimit["bodyLimitMiddleware (MAX_BODY_BYTES)"]
  BodyLimit --> Csrf["csrfProtection (Origin/Referer check; webhook exempt)"]
  Csrf --> Idem["idempotency (Idempotency-Key replay/409)"]
  Idem --> Cors["cors (CORS_ORIGIN + credentials)"]
  Cors --> RateLimit["apiRateLimit (tighter limits on /auth/*)"]
  RateLimit --> Routes["/api/v1 Routes (/health, /github, /auth, /repositories, /reviews, /issues, /settings)"]
```

### Monorepo package boundaries

```mermaid
flowchart LR
  WebApp["apps/web"] --> Shared["@revorbit/shared"]
  WebApp --> Validators["@revorbit/validators"]

  ApiApp["apps/api"] --> Github["@revorbit/github"]
  ApiApp --> Queue["@revorbit/queue"]
  ApiApp --> Db["@revorbit/database"]
  ApiApp --> Validators
  ApiApp --> Logger["@revorbit/logger"]
  ApiApp --> Shared

  WorkerApp["apps/worker"] --> Ai["@revorbit/ai"]
  WorkerApp --> Github
  WorkerApp --> Queue
  WorkerApp --> Db
  WorkerApp --> Logger
  WorkerApp --> Shared

  Ai --> Shared
  Github --> Shared
  Queue --> Shared
  Validators --> Shared
```

### Autonomy & capability model

Autonomy levels are additive and mapped centrally in `packages/shared/src/autonomy.ts`. Every GitHub write operation asserts an explicit capability rather than checking autonomy strings inline.

```mermaid
flowchart LR
  Observe["OBSERVE: ANALYZE"] --> Suggest["SUGGEST: + COMMENT"]
  Suggest --> Propose["PROPOSE: + CREATE_BRANCH, COMMIT_CHANGES, CREATE_PR"]
  Propose --> Autonomous["AUTONOMOUS: + REQUEST_CHANGES"]
```

### Data model

```mermaid
erDiagram
  User ||--o| UserSettings : "has defaults"
  User ||--o{ Installation : "owns"
  Installation ||--o{ Repository : "contains"
  Repository ||--o| RepositorySettings : "configured by"
  Repository ||--o{ Review : "has"
  Repository ||--o{ Issue : "tracks"
  Review ||--o{ ReviewComment : "contains"

  User {
    string id PK
    int githubId UK
    string login
    string email UK
    string resetTokenHash UK
  }
  UserSettings {
    string id PK
    string userId UK
    string defaultModel
    int defaultMaxFiles
    AutonomyLevel defaultAutonomy
  }
  Installation {
    string id PK
    int githubId UK
    string accountLogin
    string accountType
    string userId FK
    int installedByGithubId
  }
  Repository {
    string id PK
    int githubId UK
    string fullName UK
    string defaultBranch
    string installationId FK
  }
  RepositorySettings {
    string id PK
    string repositoryId UK
    boolean enabled
    Role role
    AutonomyLevel autonomyLevel
    string model
    int maxFiles
    int maxTokens
  }
  Review {
    string id PK
    string repositoryId FK
    int pullNumber
    string headSha
    ReviewStatus status
    boolean partial
    int chunksAnalyzed
    int chunksFailed
  }
  ReviewComment {
    string id PK
    string reviewId FK
    string filePath
    int line
    FindingCategory category
    Severity severity
    boolean inline
  }
  Issue {
    string id PK
    string repositoryId FK
    int number
    IssueStatus status
    IssueType issueType
    float confidence
    string fixBranch
    int fixPullNumber
  }
  WebhookDelivery {
    string id PK
    string event
    string action
    string repository
  }
```

## Monorepo structure

```text
revorbit/
├── apps/
│   ├── api/                  # Hono backend (REST APIs, webhooks, auth)
│   ├── web/                  # Next.js dashboard (port 3001)
│   └── worker/               # Background worker (AI review jobs)
│
├── packages/
│   ├── ai/                   # AI providers, prompts, output parsing
│   ├── database/             # Prisma schema & migrations
│   ├── github/               # GitHub App auth, webhooks, diff mapping, API wrapper
│   ├── logger/               # Shared structured logging
│   ├── queue/                # BullMQ queue wrappers (reviews, issues)
│   ├── shared/               # Common types, roles, autonomy, constants & utilities
│   ├── validators/           # Shared input validation
│   ├── eslint-config/        # Shared ESLint config
│   └── typescript-config/    # Shared TypeScript config
│
├── infrastructure/           # Docker (compose, backend image, entrypoint script)
├── heroku.yml                # Heroku container deployment manifest
├── render.yaml               # Render Free Docker Blueprint
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

**Architecture rule:** Apps are things you run. Packages are code you import. Apps depend on packages, never the other way around.

## Tech stack

- **Backend:** TypeScript, Node.js, Hono, Zod
- **Frontend:** Next.js, React, TailwindCSS, shadcn/ui
- **Database:** PostgreSQL + Prisma
- **Queue & cache:** Redis, BullMQ
- **Orchestration:** Turborepo, pnpm workspaces
- **AI:** Any OpenAI-compatible provider (OpenAI, OpenRouter, Groq, Ollama, LM Studio, etc.)

## Getting started

### Prerequisites

- Node.js >= 18
- pnpm 9
- A PostgreSQL database (local, or Neon for serverless)
- Redis (local, or Upstash / Redis Cloud)
- A GitHub App (see [GitHub App & OAuth setup](#github-app--oauth-setup))
- An OpenAI-compatible AI provider API key

### Install

```bash
pnpm install
```

### Configure environment

Copy the example file and fill in your values:

```bash
cp .env.example .env
```

Key variables:

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis connection string (or use `REDIS_HOST`/`REDIS_PORT`/...) |
| `GITHUB_APP_ID` | GitHub App ID |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth app credentials |
| `GITHUB_WEBHOOK_SECRET` | Secret used to sign GitHub webhooks |
| `GITHUB_PRIVATE_KEY` / `GITHUB_PRIVATE_KEY_PATH` | GitHub App private key |
| `AI_API_KEY` | API key for your AI provider |
| `AI_BASE_URL` | OpenAI-compatible base URL (empty for OpenAI) |
| `AI_MODEL` | Model name (e.g. `gpt-4o-mini`) |
| `SESSION_SECRET` | Signs the session cookie (min 16 chars) |
| `RESEND_API_KEY` | Resend API key for password-reset emails (`/forgot-password` throws in production without it; development logs to console) |
| `WORKER_CONCURRENCY` | Reviews processed in parallel by the worker |
| `MAX_BODY_BYTES` | Maximum accepted request body size |
| `CORS_ORIGIN` / `WEB_ORIGIN` | Dashboard origin (e.g. `http://localhost:3001`) |

### Database setup

```bash
pnpm --filter database exec prisma migrate deploy
```

### Run locally

```bash
pnpm dev
```

This starts all apps via Turborepo:

- API on `http://localhost:3000`
- Dashboard on `http://localhost:3001`
- Worker connects to Redis and processes review jobs

### Optional: Docker for Postgres + Redis

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis
```

## GitHub App & OAuth setup

Revorbit uses GitHub in two places (either one GitHub App handling both OAuth + repository webhooks, or a dedicated OAuth App for login + a GitHub App for repository automation):

1. Go to **Settings → Developer settings → GitHub Apps** (and **OAuth Apps**, if using separate OAuth credentials) and create or update your app(s):
2. Under **Authorization / Callback URL**:
   - Local: `http://localhost:3000/api/v1/auth/github/callback`
   - Production (with Vercel proxy `NEXT_PUBLIC_USE_API_PROXY=true`): `https://<your-frontend-domain>/api/v1/auth/github/callback` (e.g. `https://revorbit.abhilov.me/api/v1/auth/github/callback`, matching `GITHUB_OAUTH_REDIRECT_URI`).
   - Production (direct backend calls): `https://<your-backend-domain>/api/v1/auth/github/callback`.
   - Set **Homepage URL** to `https://<your-frontend-domain>` and *(optional)* **Setup URL** to `https://<your-frontend-domain>/dashboard/repositories`.
3. On the **GitHub App**, set **Webhook URL** to `https://<your-backend-domain>/api/v1/github/webhook` (e.g. `https://api.revorbit.abhilov.me/api/v1/github/webhook`, or your tunnel URL locally) and set a **Webhook secret** matching `GITHUB_WEBHOOK_SECRET`.
4. Grant **Repository permissions**:
   - **Contents**: *Read and write* (read for context fetching; write for `PROPOSE`/`AUTONOMOUS` fix branches and commits)
   - **Pull requests**: *Read and write* (post reviews and open draft fix PRs)
   - **Issues**: *Read-only* (or *Read and write*, for issue triage and `revorbit analyze` / `revorbit fix` triggers)
   - **Metadata**: *Read-only*
5. Grant **Account permissions**:
   - **Email addresses**: *Read-only* (used during GitHub OAuth sign-in when primary email is private)
6. Subscribe to **Webhook events**:
   - **Pull request** (`pull_request`)
   - **Pull request review comment** (`pull_request_review_comment`, for `@revorbit` replies in inline review threads)
   - **Issues** (`issues`)
   - **Issue comment** (`issue_comment`, for `@revorbit` PR replies and `revorbit analyze` / `revorbit fix` on issues)
   - **Installation** / **Installation repositories** (ensure repository add/remove events are enabled)
7. Copy the **App ID** (`GITHUB_APP_ID`), **Client ID** (`GITHUB_CLIENT_ID`), and generate a **Client secret** (`GITHUB_CLIENT_SECRET`).
8. Generate and download a **Private key** (`*.pem`):
   - Locally: point `GITHUB_PRIVATE_KEY_PATH` to the `.pem` file.
   - Production container: set `GITHUB_PRIVATE_KEY` with the PEM contents (single-line `\n`-escaped or multiline).
9. Install the app on your target repositories.

For local development behind a tunnel, any HTTP tunnel works. On Windows, start `cloudflared` against the API's IPv4 loopback address (not `localhost`, which can resolve to IPv6):

```bash
cloudflared tunnel --url http://127.0.0.1:3000
```

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run all apps in watch mode |
| `pnpm build` | Build all packages and apps |
| `pnpm lint` | Lint all packages and apps |
| `pnpm check-types` | Type-check all packages and apps |
| `pnpm test` | Run the unit tests |
| `pnpm format` | Format all TypeScript/TSX/markdown files |

### Testing

Tests use Node's built-in test runner (`node:test`) via `tsx` — no test framework
dependency. They cover the logic where a mistake is expensive and the code is pure:

- **`packages/shared`** — autonomy-to-capability mapping (monotonic ladder, zero write capabilities at `OBSERVE`), `@revorbit` / `@revorbit fix` mention parsing, and bot-sender detection.
- **`packages/github`** — diff position resolution for added, deleted, context, multi-hunk,
  new-file and deleted-file diffs, plus the unmapped-finding fallback path.
- **`packages/ai`** — generated-fix path validation (traversal, CI workflows, secrets,
  lockfiles), review-response parsing against the severity and category unions, PR reply & fix generation, and diff
  chunking.

Run with `pnpm test`. GitHub and AI integrations are never called for real.

## How reviews are generated

- Changed files are fetched from GitHub as diffs and chunked (`packages/ai/src/chunker.ts`).
- Each chunk is sent to the AI model with a system prompt (`packages/ai/src/prompts.ts`) built from the repository's role, enabled focus areas, and custom instructions. Disabled focus areas are omitted from the prompt entirely.
- The model returns strict JSON: a summary plus comments with `filePath`, `line`, `severity`, `title`, `body`, `problemCode`, and `fixedCode`.
- The worker validates the response (`packages/ai/src/parser.ts`), drops any comment referencing a file that was not actually sent to the model, then posts the rest to GitHub as inline comments (`apps/worker/src/index.ts`).
- Chunks are reviewed with bounded concurrency, and a single failed chunk is logged rather than discarding the findings from the chunks that succeeded.
- Comments with a `fixedCode` render on GitHub with a **Commit suggestion** button, so the reviewer can apply the fix in one click.
- Developers can tag `@revorbit <question>` in any PR comment or inline review thread for commit-aware follow-up replies, or tag `@revorbit fix <instructions>` (on repositories with `PROPOSE` or `AUTONOMOUS` autonomy) to generate and commit a validated fix directly onto the PR's branch.

## Review categories

Revorbit asks the AI to check issues in priority order:

1. **Security** — hardcoded secrets, unsafe code execution, injection, insecure auth, exposed data.
2. **Bugs** — logic errors, race conditions, null/undefined access, incorrect error handling.
3. **Best practices** — improper patterns, missing error handling, unsafe type usage, deprecated APIs.
4. **Code quality** — duplication, dead code, unclear naming, complex functions.
5. **Maintainability** — tight coupling, missing tests, hard-to-change configuration.
6. **Performance** — N+1 queries, unnecessary re-renders, blocking operations, unbounded memory.

At most 10 issues are reported per review, and only confident ones — style-only nits are ignored.

## Review behavior

Each repository carries its own review profile, edited from the dashboard under
**AI behavior** or **Repository settings**:

- **Role** (`REVIEWER`, `SECURITY_RESEARCHER`, `DEVELOPER`, `HELPER`) — sets the reviewer's lens
  and which findings it leads with. Role prompts are centralised in `packages/ai/src/prompts.ts`.
- **Focus areas** (`security`, `correctness`, `performance`, `style`) — disabled areas are
  removed from the system prompt entirely, so the reviewer stops reporting on them. With every
  area disabled, a review returns no findings.
- **Custom instructions** — free text appended to the system prompt alongside the role.
- **Max files** and **max tokens** — per-repository limits configured from repository settings (the AI model itself is managed server-side via `AI_MODEL` on the worker).

Every finding carries a **category** (`bug`, `security`, `performance`, `quality`,
`maintainability`, `architecture`) and a **severity** (`info`, `low`, `medium`, `high`, `critical`).

Initial PR reviews are only ever reported as GitHub comments and suggestions; repository code is only committed when explicitly requested via `@revorbit fix` on a PR (or `revorbit fix` via GitHub issue webhook) when autonomy is `PROPOSE` or `AUTONOMOUS`.

### Partial reviews

A pull request is split into diff chunks and analysed with bounded concurrency. If some chunks
fail — a provider timeout, malformed output — the surviving findings are kept, the review is
persisted with `partial: true`, and the dashboard and the GitHub review body both state that the
review does not cover the entire pull request. A partial review is never presented as complete.

## Autonomy

Each repository is configured with how much authority Revorbit has:

| Level | Capabilities granted |
| --- | --- |
| `OBSERVE` | `ANALYZE` |
| `SUGGEST` | `ANALYZE`, `COMMENT` |
| `PROPOSE` | `ANALYZE`, `COMMENT`, `CREATE_BRANCH`, `COMMIT_CHANGES`, `CREATE_PR` |
| `AUTONOMOUS` | the above plus `REQUEST_CHANGES` |

Autonomy is never compared directly at a call site. Every GitHub write resolves its required
capability through `hasCapability` / `assertCapability` in `packages/shared/src/autonomy.ts`, so
the authority model lives in exactly one place. `OBSERVE` repositories are analysed and stored but
never posted to GitHub.

## Issue intelligence (backend pipeline)

The backend and worker still include webhook-driven issue intelligence: issues opened on connected repositories are triaged (`bug`, `feature`, `security`, `documentation`, `performance`, `other`) with a confidence score, suspected files, and a proposed implementation approach. *(The web dashboard focuses on connected repositories, AI behavior, and pull request reviews rather than displaying an issues tab.)*

Commenting `revorbit fix` on an issue triggers a proposed fix via webhook when the repository's autonomy is at least `PROPOSE`. Revorbit creates `revorbit/fix-<number>`, commits the generated files, and opens a **draft** pull request. Drafts are never merged by Revorbit.

Issue bodies and repository content are untrusted input. The analysis prompts label them as data
and keep the output contract outside the untrusted block.

## Password reset

`/forgot-password` issues a single-use, one-hour token and emails a reset link. Only a SHA-256
hash of the token is stored, so a database read cannot mint reset links. Accounts created
through GitHub OAuth have no password and cannot use this flow.

Delivery goes through a pluggable mailer: with `RESEND_API_KEY` set it sends via Resend;
without it, development logs the message (including the link) instead, while production throws an
error when `/forgot-password` attempts delivery without `RESEND_API_KEY`.

## Security notes

- Sessions are opaque Redis keys whose cookie value is HMAC-signed with `SESSION_SECRET`. A
  secondary index tracks every session per user, so a password reset revokes all of them — a
  session stolen before the reset does not survive it.
- The session cookie's `Secure` flag follows the configured `WEB_ORIGIN` scheme, not `NODE_ENV`,
  so a staging deployment served over HTTPS does not send the cookie in the clear.
- The GitHub OAuth `state` is single-use and verified against Redis, preventing login CSRF.
- Mutating requests are checked against an allow-list of origins. `SameSite=Lax` already blocks
  cross-site form posts, but the origin check also covers sibling-subdomain and top-level
  navigation cases. Requests with no `Origin` or `Referer` are rejected rather than trusted.
- Webhook payloads are verified with HMAC-SHA256 over the raw body before parsing. The webhook is
  exempt from the origin check because it is authenticated by signature, not by cookie.
- Webhook deliveries are claimed by `x-github-delivery` before any work, so GitHub redeliveries
  are no-ops. A failed delivery releases its claim so it can be retried.
- Every repository and review query is scoped to the caller's installation; cross-tenant access
  returns `404` rather than `403` so ids cannot be probed.
- Duplicate webhook deliveries cannot create a second review: a unique constraint covers
  `(repositoryId, pullNumber, headSha)`, BullMQ dedupes by `jobId`, and a previously failed review
  is reset and retried.
- Dashboard mutations accept an optional `Idempotency-Key`. A retry with the same key and body
  replays the cached response; the same key with a different body is rejected with `409`. This
  covers the cookie-auth case where an applied request is retried because its response was lost.
- Bot-authored comments and `revorbit/` bot PRs are ignored (`isBotSender`), and PR replies/fixes require an explicit `@revorbit` tag on `action === "created"` events, preventing infinite reply loops.
- Every GitHub write is gated on an autonomy capability resolved from repository settings. Direct PR commits via `@revorbit fix` also reject external fork PRs safely and validate all target paths before writing.
- The credential endpoints (`/auth/login`, `/auth/signup`, password reset) are rate limited far
  more tightly than the rest of the API.
- Model output is validated against the files actually sent, so a prompt-injected model cannot
  attach invented findings to unrelated files.
- Job payloads carry identifiers only; the worker re-fetches pull requests and issues from GitHub
  when the job runs, so a large diff is never serialised into Redis.
- Generated fixes cannot write to arbitrary paths. Paths are normalised, rejected for traversal,
  absolute form, git internals, CI workflows, dotfiles, credentials and lockfiles, and bounded by
  file count and size. This matters because a merged fix is code execution.

### Idempotency

Three separate mechanisms cover three different failure modes:

| Scope | Mechanism |
| --- | --- |
| Webhook delivery | `x-github-delivery` claimed in the database before any work |
| Review creation | unique constraint on `(repositoryId, pullNumber, headSha)` |
| Queue jobs | BullMQ `jobId` derived from the review or issue id |
| Dashboard mutations | client-sent `Idempotency-Key` with a cached response |

## Diff-aware reviews

GitHub rejects a review outright when any comment references a line outside the diff. Findings are
therefore resolved against the patch before they are posted (`packages/github/src/diff.ts`):

- Each file's patch is parsed into the set of commentable line numbers on the left and right sides
  by walking the unified diff and tracking the old and new line cursors.
- A line present on both sides resolves to `RIGHT`, because the model is shown the patch where
  context and added lines are new-file numbering.
- A line that exists only on the old side — a deletion — resolves to `LEFT`.
- A finding with no anchorable line is never dropped and never snapped to a nearby line. It is
  published in the review body instead, with the reason stated.

Only validated comments reach `pulls.createReview`, so a single unmappable finding cannot fail the
whole review.

## Repository settings

Each repository can be configured per its `RepositorySettings` record:

- `enabled` — whether Revorbit reviews this repo.
- `role` — reviewer role (`REVIEWER`, `SECURITY_RESEARCHER`, `DEVELOPER`, `HELPER`).
- `security` / `correctness` / `performance` / `style` — which focus areas the prompt includes.
- `customPrompt` — extra instructions appended to the system prompt.
- `autonomyLevel` — how much authority the agent has (`OBSERVE` … `AUTONOMOUS`).
- `model` — server-assigned AI model stored in `RepositorySettings` (defaults to worker `AI_MODEL`; not exposed as a selector in the dashboard).
- `maxFiles` — max number of changed files to send to the model.
- `maxTokens` — cap on the AI response length.

Account-level defaults live in `UserSettings` (default max files, default autonomy, review toggles, and
notification preferences) and are applied to repositories as they are connected. Existing
repositories keep their own settings and can be changed individually at any time.

## Review & issue pipelines

### Pull request review sequence

```mermaid
sequenceDiagram
  autonumber
  participant GH as GitHub
  participant API as apps/api (Webhook)
  participant DB as PostgreSQL
  participant Q as Redis / BullMQ (reviews)
  participant W as apps/worker
  participant AI as @revorbit/ai + LLM

  GH->>API: POST /api/v1/github/webhook (pull_request)
  API->>API: Verify HMAC-SHA256 over raw body
  API->>DB: Claim x-github-delivery in WebhookDelivery
  API->>DB: Upsert Repository & RepositorySettings
  API->>DB: Create Review (unique repo + PR + headSha)
  API->>Q: Enqueue process-review (identifiers only)
  API-->>GH: 200 OK

  Q->>W: Deliver job (concurrency = WORKER_CONCURRENCY)
  W->>DB: Update Review status = IN_PROGRESS
  W->>GH: Fetch PR headSha, changed files & dependency context
  W->>AI: Clamp & chunk diff, run bounded-concurrency analysis
  AI-->>W: Validated JSON summary + up to 10 findings (partial flag if chunks fail)

  alt Autonomy grants COMMENT
    W->>W: Map findings to LEFT/RIGHT diff positions (unmapped -> body)
    W->>GH: pulls.createReview on headSha
  else OBSERVE autonomy
    W->>W: Skip GitHub write
  end

  W->>DB: Transaction: Review (COMPLETED, partial) + ReviewComment rows (inline flag)
```

### Mention-gated PR reply & fix flow

```mermaid
flowchart TD
  PrComment["Trigger: pull_request_review_comment or PR issue_comment (created)"] --> BotCheck{"isBotSender?"}
  BotCheck -->|Yes| Ignore["Ignore (prevents bot reply loops)"]
  BotCheck -->|No| MentionCheck{"parsePrMentionCommand (@revorbit)"}
  MentionCheck -->|Not tagged| Ignore
  MentionCheck -->|@revorbit question| ReplyAi["replyEngine.replyToPullRequest (PR commits, diff, thread, context)"]
  ReplyAi --> PostReply["Reply in review thread or PR conversation with commit SHA"]

  MentionCheck -->|@revorbit fix| CommitCap{"Assert COMMIT_CHANGES & !isFork"}
  CommitCap -->|Denied or fork PR| AdvisoryReply["Post reply explaining requirement + suggested fix"]
  CommitCap -->|Allowed| GenPrFix["replyEngine.generatePullRequestFix (full head files)"]
  GenPrFix --> ValidatePrFix["validateFixFiles (reject unsafe paths)"]
  ValidatePrFix --> CommitPr["Commit directly to PR head branch"]
  CommitPr --> ConfirmReply["Reply on PR thread/conversation with new commit SHA"]
```

### Issue intelligence & fix proposal flow

```mermaid
flowchart TD
  Trigger["Trigger: GitHub issues (opened/reopened), comment 'revorbit analyze' / 'revorbit fix', or Dashboard API"] --> JobType{"Job type in BullMQ 'issues' queue"}

  JobType -->|analyze-issue| FetchIssue["Fetch issue + defaultBranch context + mentioned paths & manifests"]
  FetchIssue --> RunTriage["issueEngine.analyzeIssue (untrusted input fenced as data)"]
  RunTriage --> SaveTriage["Update Issue: COMPLETED, issueType, confidence, summary, proposedApproach, suspectedFiles"]

  JobType -->|generate-issue-fix| CapGate{"Assert CREATE_BRANCH, COMMIT_CHANGES, CREATE_PR"}
  CapGate -->|Denied| SkipFix["Log capability_denied and abort"]
  CapGate -->|Granted| ClaimIssue["Single-flight DB claim (where fixPullNumber is null)"]
  ClaimIssue --> FetchSuspects["Fetch suspectedFiles context from baseBranch"]
  FetchSuspects --> GenFix["issueEngine.generateFix"]
  GenFix --> PathGuard["validateFixFiles (reject traversal, .github/workflows, .env, secrets, lockfiles)"]
  PathGuard --> CreateBranch["createOrResetBranch revorbit/fix-<number> from baseSha"]
  CreateBranch --> CommitFiles["Commit validated files"]
  CommitFiles --> DraftPR["Open Draft Pull Request for human review"]
  DraftPR --> UpdateIssue["Persist status COMPLETED, fixBranch & fixPullNumber on Issue"]
  UpdateIssue --> IssueComment["Comment on GitHub Issue with PR, branch & commit SHA"]
```

Both worker queues run a periodic stale-job recovery sweep (`STALE_REVIEW_TIMEOUT_MS` = 30 min, `STALE_SWEEP_INTERVAL_MS` = 5 min) and drain in-flight jobs on `SIGTERM` / `SIGINT`.

## Infrastructure & deployment

`infrastructure/docker/` provides two deployment modes:

- `backend.Dockerfile` + `start-backend.sh` — unified backend image running **embedded Redis** (`127.0.0.1:6379` with AOF persistence, `--maxmemory-policy noeviction`, and optional `REDIS_MAXMEMORY`), `apps/api`, and `apps/worker` together in one container via direct `tsx` execution (avoiding redundant `pnpm` parent processes). Set `RUN_MIGRATIONS=true` on single-instance deployments to run `prisma migrate deploy` on boot, and leave `REDIS_URL` empty to use embedded Redis.
- `docker-compose.yml` — local/container orchestration for `postgres`, standalone `redis` / `worker`, or the all-in-one `backend` service (`docker compose -f infrastructure/docker/docker-compose.yml up -d --build backend`).

### Production deployment topology (Vercel + Azure VM)

```mermaid
flowchart LR
  Browser["Browser (HTTPS)"] --> Vercel["Vercel apps/web (revorbit.abhilov.me)"]
  Vercel -->|"/api/v1/* rewrite proxy (API_PROXY_TARGET)"| Caddy["Caddy TLS Reverse Proxy (api.revorbit.abhilov.me)"]
  GH["GitHub Webhooks"] -->|"POST /api/v1/github/webhook (HMAC-SHA256)"| Caddy
  Caddy -->|"localhost:3000"| Container
  subgraph AzureVM["Azure Linux VM (Docker)"]
    subgraph Container["revorbit-backend container"]
      Api["apps/api (:3000)"]
      Worker["apps/worker (BullMQ)"]
      EmbeddedRedis[("Embedded redis-server (127.0.0.1:6379 + AOF)")]
      Api <--> EmbeddedRedis
      Worker <--> EmbeddedRedis
    end
  end
  Api <--> Postgres[("Neon PostgreSQL")]
  Worker <--> Postgres
  Worker <-->|"Installation Octokit"| GH
  Worker <-->|"Structured JSON"| LLM["AI Provider"]
```

- **Frontend (`apps/web`) on Vercel**: Set Root Directory to `apps/web`, enable monorepo root source inclusion, set `NEXT_PUBLIC_USE_API_PROXY=true`, and set `API_PROXY_TARGET=https://<your-backend-domain>` so auth cookies stay first-party on `https://<your-frontend-domain>`. Alternatively, call the backend directly via `NEXT_PUBLIC_API_ORIGIN`.
- **Backend (`apps/api` + `apps/worker` + embedded Redis)**: Run `infrastructure/docker/backend.Dockerfile` on an Azure/VPS Docker host behind Caddy (for automatic Let's Encrypt TLS) with a persistent Docker volume mounted at `/data/redis`, or deploy via [render.yaml](render.yaml) / [heroku.yml](heroku.yml) connected to managed PostgreSQL (`DATABASE_URL`, e.g. Neon), with `CORS_ORIGIN`, `WEB_ORIGIN`, and `GITHUB_OAUTH_REDIRECT_URI` set to your deployed frontend origin.

## License

TBD
