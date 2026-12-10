# Findly AI — Intelligent Campus Lost & Found Platform

Findly AI is a full-stack, multi-agent campus Lost & Found application built with **React**, **TypeScript**, **Express**, **Google Gemini API (`@google/genai`)**, **Firebase Authentication**, **Cloud Firestore**, and **Cloud Storage**.

---

## Multi-Agent AI Architecture

Every lost or found report runs through a coordinated 7-agent workflow controlled by `src/agents/orchestrator.ts`:

1. **Agent 1 — Image Intelligence Agent** (`src/agents/geminiServerAgents.ts`): Analyzes uploaded photographs on the server with Gemini Vision (`gemini-4-hydrogen`), returning strict JSON (`detectedCategory`, `primaryColors`, `shapeAndForm`, `visibleBrand`, `distinguishingTraits`, `imageQuality`). Never fabricates visual details and dampens confidence on blurry or unclear images.
2. **Agent 2 — Description Analysis Agent**: Extracts canonical keywords, synonyms (e.g., `rucksack` ↔ `backpack`, `ultrabook` ↔ `laptop`), and distinguishing features.
3. **Agent 3 — Location & Time Agent** (`src/agents/matchingEngine.ts`): Evaluates campus building proximity via a spatial graph and validates chronological consistency (penalizing reports where the found timestamp precedes the loss time).
4. **Agent 4 — Matching Agent**: Combines weighted signals (**35% Image**, **30% Description**, **20% Location**, **15% Time**) with transparent breakdowns and an anti-image-only safeguard.
5. **Agent 5 — Ownership Verification Agent**: Generates non-leaking questions from protected finder secrets stored exclusively on the server / isolated Firestore `/reports/{id}/secrets/verification` subcollection. Evaluates claimant responses server-side and escalates ambiguous, vague, or high-value borderline claims to **Manual Review Required**.
6. **Agent 6 — Notification Agent**: Dispatches privacy-safe alerts with read/unread tracking across match, verification, handover, and recovery milestones.
7. **Agent 7 — Recovery Coordination Agent**: Coordinates staffed campus desk handovers and requires **dual confirmation** (both claimant and finder) before transitioning an item to `Recovered`.

---

## Installation & Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

The Express + Vite server runs on `http://localhost:3000`.

### Environment Variables (`.env`)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes (for live Gemini) | Server-side Gemini API key. Never exposed to the browser. |
| `PORT` | No | Server port (default `3000`, overridden by Cloud Run). |
| `APP_URL` | No | Deployed application origin URL. |
| `GCS_BUCKET_NAME` | No | Optional Google Cloud Storage bucket for production image storage. |
| `GOOGLE_CLOUD_PROJECT` | No | Optional GCP project ID for Cloud Run deployment. |

---

## Firebase & Security Configuration

1. Client configuration is loaded from `firebase-applet-config.json` (including explicit `firestoreDatabaseId`).
2. Hardened Firestore rules are defined in `firestore.rules` and validated via `@firebase/eslint-plugin-security-rules`:
   - Default-deny catch-all at root.
   - User PII isolated in `/users/{userId}/private/{docId}` (readable only by owner or verified admin).
   - Finder verification secrets isolated in `/reports/{reportId}/secrets/{secretId}` (`allow list: if false`, `allow get` strictly restricted to finder or verified admin).
   - Match scores locked against client-side tampering; terminal states (`Recovered`, `Closed`) locked for non-admins.
3. **Email/Password Sign-In**: Google Sign-In is pre-provisioned automatically. To also enable Email/Password accounts, enable the **Email/Password** sign-in provider in Firebase Console → Authentication → Sign-in method.
4. **Demo Workspace Mode**: Clearly labelled demo personas (Student Claimant, Finder, Campus Admin) allow immediate exploration of all workflows without modifying live Firestore records.

---

## Testing & Verification

```bash
# Run multi-agent matching engine, workflow, and Firestore security invariant tests
npm test
npx tsx --test firestore.rules.test.ts

# Lint Firestore security rules
npx eslint firestore.rules

# Type-check & production build
npm run lint
npm run build
```

---

## Deploying to Google Cloud Run

A production multi-stage `Dockerfile` is included in the repository root.

```bash
# Build and deploy directly from source using Cloud Build
gcloud run deploy findly-ai \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --set-env-vars NODE_ENV=production
```

Ensure `firebase-applet-config.json` and your Firestore security rules (`firebase deploy --only firestore:rules`) are deployed to your Firebase project prior to production traffic.
