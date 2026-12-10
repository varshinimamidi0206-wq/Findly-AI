# Findly AI — System Architecture

Findly AI is a full-stack TypeScript application combining a React SPA frontend, an Express API server, a 7-agent AI matching and ownership verification pipeline (`@google/genai`), and Firebase Authentication / Firestore / Cloud Storage.

---

## 1. Layered Folder Architecture

```text
findly-ai/
├── server.ts                         # Express entry point, Vite dev middleware, Cloud Run graceful shutdown
├── src/
│   ├── constants/findly.ts           # Single source of truth for domain constants & scoring thresholds
│   ├── types/findly.ts               # Shared TypeScript interfaces & strict union types
│   ├── agents/                       # Pure, browser-safe 7-agent domain logic + isolated server runners
│   │   ├── imageAgent.ts             # Agent 1: Image payload normalization & visual similarity
│   │   ├── descriptionAgent.ts       # Agent 2: Canonical NLP lexicon & feature similarity
│   │   ├── locationTimeAgent.ts      # Agent 3: Campus spatial graph & chronological validation
│   │   ├── matchingAgent.ts          # Agent 4: Multi-signal weighted matching & duplicate guard
│   │   ├── verificationAgent.ts      # Agent 5: Deterministic verification & anti-auto-approval guardrails
│   │   ├── notificationAgent.ts      # Agent 6: Privacy-safe dual-party notification builder & deduplicator
│   │   ├── recoveryAgent.ts          # Agent 7: Safe campus handover & dual-party confirmation state machine
│   │   ├── index.ts                  # Pure browser-safe agent barrel exports
│   │   └── server/                   # Server-only Gemini SDK runners & orchestrator (never bundled into client)
│   │       ├── geminiClient.ts       # Gemini SDK client, retry/timeout wrapper, bounded LRU/TTL caches
│   │       ├── imageVisionRunner.ts  # Agent 1 Gemini Vision server adapter
│   │       ├── descriptionNlpRunner.ts # Agent 2 Gemini NLP server adapter
│   │       ├── verificationLlmRunner.ts # Agent 5 Gemini question generator & evaluator
│   │       └── orchestrator.ts       # Central pipeline coordinating Agents 1, 2, 3, 4, and 6
│   ├── server/                       # Express API backend
│   │   ├── config.ts                 # Centralized backend runtime limits, timeouts, cache sizes
│   │   ├── security.ts               # CORS allowlist, headers, auth/RBAC, sanitization, magic-byte validation, rate limiter
│   │   ├── store.ts                  # Server-side secret vault & authoritative match/verification state
│   │   ├── cache.ts                  # Bounded SHA-256 LRU/TTL response cache
│   │   ├── logger.ts                 # Cloud Logging structured JSON logger with PII/secret redaction
│   │   └── routes/                   # Domain-separated route registrars + typed error handler
│   │       ├── index.ts              # Composes sub-routers and exports apiErrorHandler
│   │       ├── shared.ts             # Entity ID guard and rate-limit middleware factory
│   │       ├── healthAndUploads.ts   # /health, /uploads/image, /secrets/register
│   │       ├── agentRoutes.ts        # /agents/analyze-image, /process-report, /verification/*
│   │       └── recoveryAndAdminRoutes.ts # /agents/handover/*, /admin/verifications/decision
│   ├── services/                     # Client-side API & Firebase integration layer
│   │   ├── api.ts                    # Typed HTTP client for /api/*
│   │   ├── reportSubmissionService.ts# Coordinates upload, agent pipeline, and Firestore persistence
│   │   └── firebase/                 # Modular Firebase SDK wrappers
│   │       ├── client.ts             # App/Auth/Firestore/Storage init & structured error reporter
│   │       ├── authService.ts        # Google/Email sign-in, sign-up, reset password, logout
│   │       ├── reportRepository.ts   # Reports, isolated secrets, matches & notifications persistence
│   │       ├── storageService.ts     # Cloud Storage item photo upload helper
│   │       └── index.ts              # Public Firebase service facade
│   ├── hooks/                        # Stateful application hooks
│   │   ├── useFindlyWorkspace.ts     # Workspace data, auth sync, notifications, admin actions
│   │   └── useToast.ts               # Auto-dismissing toast hook with unmount timer cleanup
│   ├── pages/                        # Top-level route views (lazy-loaded in App.tsx)
│   │   ├── AuthView.tsx
│   │   ├── DashboardView.tsx
│   │   ├── MatchesView.tsx
│   │   ├── MyReportsView.tsx
│   │   ├── NotificationsView.tsx
│   │   ├── ProfileView.tsx
│   │   └── AdminDashboardView.tsx
│   ├── components/                   # Focused, single-responsibility UI components
│   │   ├── common/                   # ErrorBoundary, ItemPhoto, PaginationControls, ScoreProgressBar
│   │   ├── layout/                   # WorkspaceSidebar (desktop rail + accessible mobile drawer)
│   │   ├── forms/                    # ReportFormView, ReportImageUploadSection
│   │   ├── matches/                  # MatchCard
│   │   ├── verification/             # VerificationModal, HandoverCoordinationPanel
│   │   └── admin/                    # AdminVerificationQueue, AdminModerationTables
│   ├── utils/                        # Pure browser utilities (imageOptimizer, reportValidation)
│   ├── data/demoSeed.ts              # Deterministic campus demo dataset
│   ├── App.tsx                       # Root application shell & lazy view router
│   └── main.tsx                      # React root mount with ErrorBoundary
└── tests/                            # Dedicated automated test suite mirroring src/
    ├── agents/                       # matchingAgent.test.ts, workflow.test.ts
    ├── server/                       # security.test.ts, server.test.ts
    ├── utils/                        # reportValidation.test.ts
    └── security/                     # firestore.rules.test.ts
```

---

## 2. End-to-End Multi-Agent Pipeline

1. **Report Intake & Validation**: `ReportFormView` validates required metadata via `src/utils/reportValidation.ts`, optimizes image dimensions on the client (`imageOptimizer.ts`), checks for duplicate submissions (`matchingAgent.detectDuplicateReport`), and hands off to `submitReportWorkflow`.
2. **Parallel Extraction (Agents 1 & 2)**: `POST /api/agents/process-report` invokes `orchestrateNewReportPipeline`, which runs **Agent 1 (`imageAgent.ts`)** and **Agent 2 (`descriptionAgent.ts`)** in parallel with SHA-256 LRU caching and graceful deterministic fallbacks when `GEMINI_API_KEY` is absent.
3. **Spatial, Temporal & Weighted Ranking (Agents 3 & 4)**: **Agent 3 (`locationTimeAgent.ts`)** computes campus graph distance and verifies chronology; **Agent 4 (`matchingAgent.ts`)** combines 35% Image + 30% Description + 20% Location + 15% Time while enforcing anti-image-only and category-mismatch safeguards.
4. **Privacy-Safe Alerts (Agent 6)**: **Agent 6 (`notificationAgent.ts`)** builds deduplicated notifications for both lost and found report owners without leaking protected finder secrets.
5. **Ownership Verification (Agent 5)**: Hidden finder traits are stored strictly server-side (`ServerStateStore`) and in Firestore `/reports/{id}/secrets/verification`. **Agent 5 (`verificationAgent.ts`)** generates non-leaking verification questions and evaluates claimant answers server-side, escalating ambiguous or high-value borderline claims to `Manual Review Required`.
6. **Safe Handover & Recovery (Agent 7)**: Once ownership is verified (or approved by an authorized admin via `POST /api/admin/verifications/decision`), **Agent 7 (`recoveryAgent.ts`)** schedules a staffed campus desk handover and transitions the case to `Recovered` only after **both claimant and finder confirm**.

---

## 3. Security & Data Boundaries

- **Zero Client Secrets & Strict Bundle Isolation**: `GEMINI_API_KEY` and `@google/genai` are imported exclusively inside `src/agents/server/` (`geminiClient.ts`, `imageVisionRunner.ts`, `descriptionNlpRunner.ts`, `verificationLlmRunner.ts`, `orchestrator.ts`), keeping all pure domain modules under `src/agents/*.ts` 100% browser-safe.
- **Server-Authoritative State**: Ownership binding (`ownerId`), verification evaluation, admin moderation (`requireAdmin`), and dual-party handover state transitions are enforced server-side.
- **Strict Input & Image Guards**: Every request passes through prototype-pollution filtering (`rejectDangerousPayloads`), XSS text sanitization (`sanitizeText`), MIME + extension + magic-byte validation (`validateImageBufferMagicBytes`), and sliding-window rate limiting.
- **Database & Storage Isolation**: Enforced via `firestore.rules`, `firestore.indexes.json`, and `storage.rules`.
