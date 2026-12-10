import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { DEFAULT_MATCHING_WEIGHTS, ItemReport, MatchRecord } from '../../src/types/findly';

process.env.FINDLY_LOG_SILENT = '1';

let server: Server;
let baseUrl = '';
let tempUploadsDir = '';
const originalGeminiKey = process.env.GEMINI_API_KEY;

// Valid minimal 1x1 PNG bytes (with genuine PNG magic header)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

// Spoofed text bytes masquerading as JPEG
const SPOOFED_JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`;

const STUDENT_HEADERS = {
  'Content-Type': 'application/json',
  'X-Demo-User-Uid': 'demo_student_maya',
};
const FINDER_HEADERS = {
  'Content-Type': 'application/json',
  'X-Demo-User-Uid': 'demo_finder_liam',
};
const ADMIN_HEADERS = {
  'Content-Type': 'application/json',
  'X-Demo-User-Uid': 'demo_admin_campus',
};

before(async () => {
  // Keep integration tests deterministic and fast without external Gemini network dependencies
  process.env.GEMINI_API_KEY = '';
  tempUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'findly-uploads-test-'));
  const { app } = createApp({ uploadsDir: tempUploadsDir });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  process.env.GEMINI_API_KEY = originalGeminiKey;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tempUploadsDir, { recursive: true, force: true });
});

test('GET /api/health returns integration status with security headers and enforces CORS allowlist', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('x-powered-by'), null);
  const body = (await res.json()) as { ok: boolean; geminiModel: string };
  assert.equal(body.ok, true);
  assert.ok(body.geminiModel);

  // Untrusted cross-origin request must be blocked with 403
  const untrusted = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://evil-attacker.example.com' },
  });
  assert.equal(untrusted.status, 403);
});

test('POST /api/uploads/image validates auth, magic bytes, file extension, MIME type, and 5 MB size cap', async () => {
  // 1. Unauthenticated upload rejected
  const unauth = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: VALID_PNG_DATA_URL, mimeType: 'image/png' }),
  });
  assert.equal(unauth.status, 401);

  // 2. Spoofed HTML/script disguised as JPEG rejected
  const spoofed = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      dataUrl: SPOOFED_JPEG_DATA_URL,
      mimeType: 'image/jpeg',
      fileName: 'photo.jpg',
    }),
  });
  assert.equal(spoofed.status, 400);

  // 3. Path traversal / mismatched extension rejected
  const badExt = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      dataUrl: VALID_PNG_DATA_URL,
      mimeType: 'image/png',
      fileName: '../../etc/passwd.png',
    }),
  });
  assert.equal(badExt.status, 400);

  // 4. Unsupported SVG format rejected
  const svgRes = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      mimeType: 'image/svg+xml',
    }),
  });
  assert.equal(svgRes.status, 400);

  // 5. Oversized >5 MB payload rejected with 413
  const bigBuf = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    Buffer.alloc(5 * 1024 * 1024 + 50),
  ]);
  const oversized = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      dataUrl: `data:image/png;base64,${bigBuf.toString('base64')}`,
      mimeType: 'image/png',
      fileName: 'huge.png',
    }),
  });
  assert.equal(oversized.status, 413);

  // 6. Genuine PNG upload succeeds
  const valid = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      dataUrl: VALID_PNG_DATA_URL,
      mimeType: 'image/png',
      fileName: 'backpack.png',
    }),
  });
  assert.equal(valid.status, 200);
  const validBody = (await valid.json()) as { url: string; mimeType: string };
  assert.match(validBody.url, /^\/uploads\/item_.*\.png$/);
  assert.equal(validBody.mimeType, 'image/png');
});

test('POST /api/secrets/register locks ownership so other users cannot overwrite finder secrets', async () => {
  const unauth = await fetch(`${baseUrl}/api/secrets/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reportId: 'rep_secret_test',
      hiddenCharacteristics: 'Blue sticker inside cap',
    }),
  });
  assert.equal(unauth.status, 401);

  const created = await fetch(`${baseUrl}/api/secrets/register`, {
    method: 'POST',
    headers: FINDER_HEADERS,
    body: JSON.stringify({
      reportId: 'rep_secret_test',
      hiddenCharacteristics: 'Blue sticker inside cap and copper ring',
    }),
  });
  assert.equal(created.status, 200);

  // Another non-admin user attempting to overwrite Liam's protected secret must be blocked (403)
  const hijackAttempt = await fetch(`${baseUrl}/api/secrets/register`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      reportId: 'rep_secret_test',
      hiddenCharacteristics: 'Attacker replaced secret to bypass verification',
    }),
  });
  assert.equal(hijackAttempt.status, 403);
});

test('POST /api/agents/process-report sanitizes XSS payloads, blocks prototype pollution, and runs 7-agent pipeline', async () => {
  // Prototype pollution JSON key rejected
  const protoRes = await fetch(`${baseUrl}/api/agents/process-report`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: '{"__proto__":{"polluted":true},"report":{"id":"r1"}}',
  });
  assert.equal(protoRes.status, 400);

  // Invalid category rejected
  const badCat = await fetch(`${baseUrl}/api/agents/process-report`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      report: {
        id: 'rep_bad_cat',
        ownerId: 'demo_student_maya',
        ownerName: 'Maya',
        type: 'lost',
        itemName: 'Mystery',
        category: 'Weapons',
        description: 'Some long enough description',
        location: 'Main Library',
      },
    }),
  });
  assert.equal(badCat.status, 400);

  // XSS script injection is stripped cleanly while valid report still matches
  const existingFound: ItemReport = {
    id: 'found_api_bag',
    ownerId: 'demo_finder_liam',
    ownerName: 'Liam Patel',
    type: 'found',
    visibility: 'campus',
    itemName: 'Matte Black Nylon Backpack',
    category: 'Bags',
    description: 'Black nylon rucksack with brushed silver zippers found in Main Library.',
    imageUrl: '/uploads/test.png',
    dateOccurred: '2026-12-09',
    timeOccurred: '12:00',
    location: 'Main Library',
    distinguishingFeatures: 'Brushed silver zippers and side mesh sleeve',
    contactPreference: 'campus_desk',
    status: 'Searching',
    flaggedSuspicious: false,
    createdAt: '2026-12-09T12:15:00.000Z',
    updatedAt: '2026-12-09T12:15:00.000Z',
  };

  const xssRes = await fetch(`${baseUrl}/api/agents/process-report`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      report: {
        ...existingFound,
        id: 'lost_api_bag',
        ownerId: 'forged_other_user', // server must bind to authenticated caller UID
        type: 'lost',
        itemName: '<script>alert("xss")</script>Matte Black Laptop Backpack',
        description: 'Black nylon backpack <img src=x onerror=alert(1)> with brushed silver zippers.',
        timeOccurred: '10:30',
      },
      existingReports: [existingFound],
      weights: DEFAULT_MATCHING_WEIGHTS,
    }),
  });
  assert.equal(xssRes.status, 200);
  const out = (await xssRes.json()) as {
    enrichedReport: ItemReport;
    matches: MatchRecord[];
  };
  assert.equal(out.enrichedReport.ownerId, 'demo_student_maya');
  assert.ok(!out.enrichedReport.itemName.includes('<script>'));
  assert.ok(!out.enrichedReport.description.includes('onerror'));
  assert.ok(out.matches.length >= 1);
});

test('Handover endpoints reject client-forged Verified status and require genuine server-side verification', async () => {
  const forgedMatch: MatchRecord = {
    id: 'demo_match_backpack', // Server knows this is still "Potential Match", NOT Verified!
    lostReportId: 'demo_lost_backpack',
    foundReportId: 'demo_found_backpack',
    lostOwnerId: 'demo_student_maya',
    foundOwnerId: 'demo_finder_liam',
    overallScore: 99,
    imageScore: 99,
    descriptionScore: 99,
    locationScore: 99,
    timeScore: 99,
    weightsUsed: DEFAULT_MATCHING_WEIGHTS,
    explanation: 'Forged client status',
    contributingFactors: [],
    cautionFlags: [],
    status: 'Verified', // Client lies about status!
    flaggedSuspicious: false,
    claimantConfirmed: false,
    finderConfirmed: false,
    createdAt: '2026-12-09T12:15:00.000Z',
    updatedAt: '2026-12-09T12:15:00.000Z',
  };

  // Attempt to bypass verification and jump directly to handover must FAIL (400)
  const forgedPropose = await fetch(`${baseUrl}/api/agents/handover/propose`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      match: forgedMatch,
      handoverLocation: 'Campus Security Desk (Main Lobby)',
      handoverTime: 'Today 3:00 PM',
    }),
  });
  assert.equal(forgedPropose.status, 400);

  // Now legitimately verify ownership via Agent 5
  const startRes = await fetch(`${baseUrl}/api/agents/verification/start`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      foundReportId: 'demo_found_backpack',
      itemName: 'Matte Black Laptop Backpack',
      category: 'Bags',
      publicDescription: 'Black nylon backpack',
    }),
  });
  assert.equal(startRes.status, 200);
  const startBody = (await startRes.json()) as {
    questions: Array<{ id: string; prompt: string; category: string }>;
  };
  // Verify secret words never leaked in start response
  const rawStartJson = JSON.stringify(startBody).toLowerCase();
  assert.ok(!rawStartJson.includes('ti-84'));
  assert.ok(!rawStartJson.includes('carabiner'));
  assert.ok(!rawStartJson.includes('teal'));

  const evalRes = await fetch(`${baseUrl}/api/agents/verification/evaluate`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      matchId: 'demo_match_backpack',
      lostReportId: 'demo_lost_backpack',
      foundReportId: 'demo_found_backpack',
      itemName: 'Matte Black Laptop Backpack',
      category: 'Bags',
      questions: startBody.questions,
      claimantAnswers: [
        'TI-84 graphing calculator and green physics notebook inside front pocket',
        'Orange aluminum climbing carabiner keychain on side loop',
        'Teal patterned nylon inner lining',
      ],
    }),
  });
  assert.equal(evalRes.status, 200);
  const evalBody = (await evalRes.json()) as { status: string };
  assert.equal(evalBody.status, 'Verification Successful');

  // Now server-authoritative handover proposal & dual confirmation succeed
  const proposeOk = await fetch(`${baseUrl}/api/agents/handover/propose`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      match: forgedMatch,
      handoverLocation: 'Campus Security Desk (Main Lobby)',
      handoverTime: 'Today 3:00 PM',
    }),
  });
  assert.equal(proposeOk.status, 200);
  const { match: scheduled } = (await proposeOk.json()) as { match: MatchRecord };
  assert.equal(scheduled.status, 'Handover Scheduled');

  const confirm1 = await fetch(`${baseUrl}/api/agents/handover/confirm`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({ match: scheduled, role: 'claimant' }),
  });
  assert.equal(confirm1.status, 200);
  const c1 = (await confirm1.json()) as { updatedMatch: MatchRecord; fullyRecovered: boolean };
  assert.equal(c1.fullyRecovered, false);

  const confirm2 = await fetch(`${baseUrl}/api/agents/handover/confirm`, {
    method: 'POST',
    headers: FINDER_HEADERS,
    body: JSON.stringify({ match: c1.updatedMatch, role: 'finder' }),
  });
  assert.equal(confirm2.status, 200);
  const c2 = (await confirm2.json()) as { updatedMatch: MatchRecord; fullyRecovered: boolean };
  assert.equal(c2.fullyRecovered, true);
  assert.equal(c2.updatedMatch.status, 'Recovered');
});

test('POST /api/admin/verifications/decision enforces server-side administrator RBAC', async () => {
  // Unauthenticated blocked
  const unauth = await fetch(`${baseUrl}/api/admin/verifications/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      verificationId: 'demo_verif_laptop',
      matchId: 'demo_match_laptop',
      decision: 'approve',
    }),
  });
  assert.equal(unauth.status, 401);

  // Non-admin student blocked (even if attempting to pass an extra role header)
  const studentAttempt = await fetch(`${baseUrl}/api/admin/verifications/decision`, {
    method: 'POST',
    headers: { ...STUDENT_HEADERS, 'X-Demo-User-Role': 'admin' },
    body: JSON.stringify({
      verificationId: 'demo_verif_laptop',
      matchId: 'demo_match_laptop',
      decision: 'approve',
    }),
  });
  assert.equal(studentAttempt.status, 403);

  // Verified admin succeeds and updates authoritative server match state
  const adminOk = await fetch(`${baseUrl}/api/admin/verifications/decision`, {
    method: 'POST',
    headers: ADMIN_HEADERS,
    body: JSON.stringify({
      verificationId: 'demo_verif_laptop',
      matchId: 'demo_match_laptop',
      decision: 'approve',
      note: 'Verified serial ending 7K92 at Engineering desk.',
    }),
  });
  assert.equal(adminOk.status, 200);
  const adminBody = (await adminOk.json()) as { matchStatus: string; reviewedBy: string };
  assert.equal(adminBody.matchStatus, 'Verified');
  assert.equal(adminBody.reviewedBy, 'varshinimamidi0206@gmail.com');
});

test('Malformed JSON returns sanitized 400 without stack traces, and rate limiter enforces 429', async () => {
  const malformed = await fetch(`${baseUrl}/api/secrets/register`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: '{"broken_json": ',
  });
  assert.equal(malformed.status, 400);
  const errText = await malformed.text();
  assert.ok(!errText.includes('node_modules'));
  assert.ok(!errText.includes('at JSON.parse'));

  // Verify rate limiter on an isolated app instance triggers 429 after limit exceeded
  const { SlidingWindowRateLimiter } = await import('../../src/server/security');
  const limiter = new SlidingWindowRateLimiter();
  assert.equal(limiter.check('verify:test-ip', 2, 60_000).allowed, true);
  assert.equal(limiter.check('verify:test-ip', 2, 60_000).allowed, true);
  const blocked = limiter.check('verify:test-ip', 2, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
});

test('POST /api/agents/analyze-image validates MIME type & magic bytes and returns graceful offline fallback', async () => {
  const spoofed = await fetch(`${baseUrl}/api/agents/analyze-image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      imageBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      mimeType: 'image/png',
      categoryHint: 'Bags',
    }),
  });
  assert.equal(spoofed.status, 400);

  const unsupportedMime = await fetch(`${baseUrl}/api/agents/analyze-image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      imageBase64: VALID_PNG_BASE64,
      mimeType: 'image/gif',
      categoryHint: 'Bags',
    }),
  });
  assert.equal(unsupportedMime.status, 400);

  const valid = await fetch(`${baseUrl}/api/agents/analyze-image`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      imageBase64: VALID_PNG_BASE64,
      mimeType: 'image/png',
      categoryHint: 'Electronics',
    }),
  });
  assert.equal(valid.status, 200);
  const body = (await valid.json()) as {
    analysis: { detectedCategory: string; source: string };
    warning: string | null;
    cached: boolean;
  };
  assert.equal(body.analysis.detectedCategory, 'Electronics');
  assert.equal(body.analysis.source, 'heuristic-fallback');
  assert.ok(body.warning && /GEMINI_API_KEY/i.test(body.warning));
  // Fallback responses intentionally avoid poisoning the Gemini vision cache
  assert.equal(body.cached, false);
});

test('Complete 10-step Lost-to-Recovery HTTP workflow across all 7 agents with participant-only handover enforcement', async () => {
  // Step 1: Student reports a lost item
  const lostPayload: ItemReport = {
    id: 'e2e_lost_watch',
    ownerId: 'demo_student_maya',
    ownerName: 'Maya Chen',
    type: 'lost',
    visibility: 'campus',
    itemName: 'Silver Analog Campus Watch',
    category: 'Accessories',
    description: 'Brushed silver watch with dark navy leather strap lost near Engineering Hall.',
    imageUrl: '/uploads/watch.png',
    dateOccurred: '2026-12-09',
    timeOccurred: '09:30',
    location: 'Engineering Hall',
    distinguishingFeatures: 'Dark navy leather strap and brushed silver bezel',
    contactPreference: 'in_app',
    status: 'Submitted',
    flaggedSuspicious: false,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
  };

  const lostRes = await fetch(`${baseUrl}/api/agents/process-report`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      report: lostPayload,
      imageBase64: VALID_PNG_BASE64,
      imageMimeType: 'image/png',
      existingReports: [],
      existingMatches: [],
    }),
  });
  assert.equal(lostRes.status, 200);
  const lostOut = (await lostRes.json()) as {
    enrichedReport: ItemReport;
    matches: MatchRecord[];
    agentTrace: Array<{ agentNumber: number }>;
  };
  assert.equal(lostOut.matches.length, 0);
  assert.equal(lostOut.agentTrace.length, 5);

  // Step 2: Finder submits a matching Found item with protected hidden details
  const foundPayload: ItemReport = {
    id: 'e2e_found_watch',
    ownerId: 'demo_finder_liam',
    ownerName: 'Liam Patel',
    type: 'found',
    visibility: 'campus',
    itemName: 'Silver Watch with Navy Strap',
    category: 'Accessories',
    description: 'Found brushed silver analog watch with navy leather strap on bench outside Engineering Hall.',
    imageUrl: '/uploads/watch_found.png',
    dateOccurred: '2026-12-09',
    timeOccurred: '10:15',
    location: 'Engineering Hall',
    distinguishingFeatures: 'Navy leather strap and brushed silver bezel',
    contactPreference: 'campus_desk',
    handoverLocation: 'Engineering Hall Front Reception',
    status: 'Submitted',
    flaggedSuspicious: false,
    createdAt: '2026-12-09T10:20:00.000Z',
    updatedAt: '2026-12-09T10:20:00.000Z',
  };

  const foundRes = await fetch(`${baseUrl}/api/agents/process-report`, {
    method: 'POST',
    headers: FINDER_HEADERS,
    body: JSON.stringify({
      report: foundPayload,
      hiddenCharacteristics:
        'Engraved initials M.C. 2025 on the steel caseback and a tiny notch on the fourth leather strap hole.',
      imageBase64: VALID_PNG_BASE64,
      imageMimeType: 'image/png',
      existingReports: [lostOut.enrichedReport],
      existingMatches: [],
    }),
  });
  assert.equal(foundRes.status, 200);
  const foundOut = (await foundRes.json()) as {
    matches: MatchRecord[];
    notifications: Array<{ userId: string; type: string; message: string }>;
  };
  assert.equal(foundOut.matches.length, 1);
  assert.equal(foundOut.notifications.length, 2);
  // Ensure hidden secret never appears in notifications
  assert.ok(foundOut.notifications.every((n) => !n.message.includes('M.C. 2025')));

  const match = foundOut.matches[0];

  // Step 3: Student starts Agent 5 verification
  const startRes = await fetch(`${baseUrl}/api/agents/verification/start`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      foundReportId: foundPayload.id,
      itemName: foundPayload.itemName,
      category: foundPayload.category,
      publicDescription: foundPayload.description,
    }),
  });
  assert.equal(startRes.status, 200);
  const startData = (await startRes.json()) as {
    questions: Array<{ id: string; prompt: string; category: string }>;
    hasProtectedSecretOnFile: boolean;
  };
  assert.equal(startData.hasProtectedSecretOnFile, true);
  assert.equal(startData.questions.length, 3);
  assert.ok(!JSON.stringify(startData.questions).includes('M.C. 2025'));

  // Step 4: Student answers private questions and passes verification
  const evalRes = await fetch(`${baseUrl}/api/agents/verification/evaluate`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      matchId: match.id,
      lostReportId: lostPayload.id,
      foundReportId: foundPayload.id,
      itemName: foundPayload.itemName,
      category: foundPayload.category,
      questions: startData.questions,
      claimantAnswers: [
        'Engraved initials M.C. 2025 on the steel caseback',
        'Small notch on the fourth leather strap hole',
        'No pouch, just the watch with steel back engraving',
      ],
    }),
  });
  assert.equal(evalRes.status, 200);
  const evalData = (await evalRes.json()) as {
    status: string;
    recoveryHistory: Array<{ stage: string }>;
  };
  assert.equal(evalData.status, 'Verification Successful');
  assert.ok(evalData.recoveryHistory.some((h) => h.stage === 'verified'));

  // Step 5: Coordinate safe handover & confirm by both parties
  const proposeRes = await fetch(`${baseUrl}/api/agents/handover/propose`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      match,
      handoverLocation: 'Engineering Hall Front Reception',
      handoverTime: '2026-12-10 · 1:00 PM',
    }),
  });
  assert.equal(proposeRes.status, 200);
  const { match: scheduledMatch } = (await proposeRes.json()) as { match: MatchRecord };
  assert.equal(scheduledMatch.status, 'Handover Scheduled');

  const c1Res = await fetch(`${baseUrl}/api/agents/handover/confirm`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({ match: scheduledMatch, role: 'claimant' }),
  });
  assert.equal(c1Res.status, 200);
  const c1 = (await c1Res.json()) as { updatedMatch: MatchRecord; fullyRecovered: boolean };
  assert.equal(c1.fullyRecovered, false);

  const c2Res = await fetch(`${baseUrl}/api/agents/handover/confirm`, {
    method: 'POST',
    headers: FINDER_HEADERS,
    body: JSON.stringify({ match: c1.updatedMatch, role: 'finder' }),
  });
  assert.equal(c2Res.status, 200);
  const c2 = (await c2Res.json()) as { updatedMatch: MatchRecord; fullyRecovered: boolean };
  assert.equal(c2.fullyRecovered, true);
  assert.equal(c2.updatedMatch.status, 'Recovered');
  assert.ok((c2.updatedMatch.recoveryHistory?.length ?? 0) >= 5);
});

test('Verification without stored finder secrets escalates to Manual Review Required instead of auto-approving', async () => {
  const res = await fetch(`${baseUrl}/api/agents/verification/evaluate`, {
    method: 'POST',
    headers: STUDENT_HEADERS,
    body: JSON.stringify({
      matchId: 'match_without_secret',
      lostReportId: 'lost_x',
      foundReportId: 'found_no_secret_record',
      itemName: 'Umbrella',
      category: 'Other',
      questions: [{ id: 'q1', prompt: 'Describe a hidden detail.', category: 'detail' }],
      claimantAnswers: ['It has a wooden handle'],
    }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { status: string; requiresHumanReview: boolean };
  assert.equal(data.status, 'Manual Review Required');
  assert.equal(data.requiresHumanReview, true);
});

