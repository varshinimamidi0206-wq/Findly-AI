# Findly AI — Intelligent Campus Lost & Found Platform

Findly AI is a full-stack, multi-agent campus Lost & Found application built with **React**, **TypeScript (strict mode)**, **Express**, **Google Gemini API (`@google/genai`)**, **Firebase Authentication**, **Cloud Firestore**, and **Cloud Storage**.

For a detailed breakdown of module boundaries and data flow, see [`docs/architecture.md`](docs/architecture.md).

---

## Project Structure

```text
findly-ai/
├── docs/architecture.md              # Detailed architecture & pipeline documentation
├── server.ts                         # Express server entry point & Vite dev middleware
├── src/
│   ├── agents/                       # 7 pure domain agents + isolated server-only Gemini runners
│   │   ├── imageAgent.ts             # Agent 1: Image normalization & visual similarity
│   │   ├── descriptionAgent.ts       # Agent 2: Canonical NLP lexicon & feature similarity
│   │   ├── locationTimeAgent.ts      # Agent 3: Location & Time Comparison
│   │   ├── matchingAgent.ts          # Agent 4: Multi-Signal Weighted Matching
│   │   ├── verificationAgent.ts      # Agent 5: Ownership Verification guardrails
│   │   ├── notificationAgent.ts      # Agent 6: Privacy-Safe Notifications
│   │   ├── recoveryAgent.ts          # Agent 7: Safe Handover & Dual Confirmation
│   │   ├── index.ts                  # Pure browser-safe barrel
│   │   └── server/                   # Server-only Gemini Vision/NLP/Verification runners + orchestrator
│   ├── components/                   # Categorized UI components (common, layout, forms, matches, verification, admin)
│   ├── pages/                        # Lazy-loaded top-level views (Dashboard, Matches, MyReports, Notifications, Profile, Admin, Auth)
│   ├── hooks/                        # Workspace state (useFindlyWorkspace) & toast lifecycle (useToast)
│   ├── services/                     # API client, reportSubmissionService & modular firebase/ services
│   ├── server/                       # Backend config, security middleware, store, cache, logger & domain routes/
│   ├── constants/findly.ts           # Shared domain constants & scoring thresholds
│   ├── types/findly.ts               # Strict TypeScript domain models
│   ├── utils/                        # Client image optimization & pure report validation
│   ├── data/demoSeed.ts              # Deterministic campus demo dataset
│   └── App.tsx
├── tests/                            # Dedicated test suites (agents, server, utils, security)
├── firestore.rules                   # Hardened Firestore RBAC & secret isolation rules
├── firestore.indexes.json            # Composite Firestore indexes
├── storage.rules                     # Hardened Cloud Storage upload rules
├── Dockerfile                        # Multi-stage Cloud Run production build
└── package.json
```

---

## Multi-Agent AI Responsibilities

Every lost or found report runs through a coordinated 7-agent workflow controlled by `src/agents/server/orchestrator.ts` (with pure, browser-safe scoring/state logic in `src/agents/*.ts` and server-only Gemini adapters in `src/agents/server/*.ts`):

1. **Agent 1 — Image Intelligence Agent** (`src/agents/imageAgent.ts` + `src/agents/server/imageVisionRunner.ts`): Analyzes uploaded photographs on the server with Gemini Vision (`gemini-4-hydrogen`), returning strict JSON (`detectedCategory`, `primaryColors`, `shapeAndForm`, `visibleBrand`, `distinguishingTraits`, `imageQuality`). Dampens confidence on unclear photos and never fabricates details.
2. **Agent 2 — Description Analysis Agent** (`src/agents/descriptionAgent.ts` + `src/agents/server/descriptionNlpRunner.ts`): Combines Gemini semantic extraction with a deterministic synonym lexicon (e.g., `rucksack` ↔ `backpack`, `ultrabook` ↔ `laptop`) and distinguishing feature scoring.
3. **Agent 3 — Location & Time Agent** (`src/agents/locationTimeAgent.ts`): Evaluates campus building proximity via a spatial graph and validates chronological consistency (penalizing reports where the found timestamp precedes the loss time).
4. **Agent 4 — Matching Agent** (`src/agents/matchingAgent.ts`): Combines weighted signals (**35% Image**, **30% Description**, **20% Location**, **15% Time**) with transparent explanations, anti-image-only safeguards, and duplicate-report detection.
5. **Agent 5 — Ownership Verification Agent** (`src/agents/verificationAgent.ts` + `src/agents/server/verificationLlmRunner.ts`): Generates non-leaking questions from protected finder secrets stored exclusively on the server / isolated Firestore `/reports/{id}/secrets/verification` subcollection. Evaluates claimant responses server-side and escalates ambiguous or high-value borderline claims to **Manual Review Required**.
6. **Agent 6 — Notification Agent** (`src/agents/notificationAgent.ts`): Dispatches deduplicated, privacy-safe dual-party alerts across match, verification, handover, and recovery milestones.
7. **Agent 7 — Recovery Coordination Agent** (`src/agents/recoveryAgent.ts`): Schedules staffed campus desk handovers and requires **dual confirmation** (both claimant and finder) before marking an item `Recovered`.

---

## Local Setup & Running

### Prerequisites
- Node.js 20+ (tested on Node.js 22)
- npm (or compatible Node package manager)

### Install & Start Development Server

```bash
npm install
cp .env.example .env
npm run dev
```

The combined Express API + Vite SPA server listens on `http://localhost:3000`.

### Required Environment Variables (`.env`)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes (for live Gemini) | Server-side Gemini API key. Never exposed to the browser. |
| `PORT` | No | HTTP server port (defaults to `3000`; set automatically by Cloud Run). |
| `APP_URL` | No | Deployed application origin URL for CORS allowlisting. |
| `GCS_BUCKET_NAME` | No | Optional Google Cloud Storage bucket for production image storage. |
| `GOOGLE_CLOUD_PROJECT` | No | Optional GCP project ID for Cloud Run deployment. |

---

## Testing & Verification Commands

```bash
# Run all unit, multi-agent workflow, security middleware, live HTTP API, and Firestore rules tests
npm test

# Strict TypeScript type-check (strict, noUnusedLocals, noUnusedParameters)
npm run lint

# Validate Firestore security rules via @firebase/eslint-plugin-security-rules
npm run lint:rules

# Build production frontend SPA and bundled Express server
npm run build
npm run build:server
```

---

## Firebase & Google Cloud Configuration

1. **Client Configuration**: Loaded from `firebase-applet-config.json` (including explicit `firestoreDatabaseId`) via `src/services/firebase/client.ts`.
2. **Firestore Security Rules** (`firestore.rules`):
   - Default-deny catch-all at root.
   - User PII isolated in `/users/{userId}/private/{docId}` (owner or verified admin only).
   - Finder secrets isolated in `/reports/{reportId}/secrets/{secretId}` (`allow list: if false`, `allow get` restricted to finder or verified admin).
   - Match scores and terminal recovery states (`Recovered`, `Closed`) locked against client tampering.
3. **Cloud Storage Rules** (`storage.rules`): Owner-scoped `items/{uid}/*`, 5 MB maximum, JPEG/PNG/WEBP only.
4. **Demo Workspace Mode**: Clearly labelled demo personas (Student Claimant, Finder, Campus Admin) allow immediate end-to-end evaluation without modifying live Firestore collections.

---

## Deploying to Google Cloud Run

The multi-stage `Dockerfile` builds the Vite SPA (`dist/`) and bundles `server.ts` into `dist/server.mjs`, runs as the non-root `node` user, binds `process.env.PORT`, emits structured Cloud Logging JSON, and configures a `/api/health` healthcheck.

```bash
gcloud run deploy findly-ai \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --set-env-vars NODE_ENV=production
```

Ensure `firebase-applet-config.json`, `firestore.rules`, `firestore.indexes.json`, and `storage.rules` are deployed to your target Firebase project before serving production traffic.
