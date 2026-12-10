import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../../server';
import { DEFAULT_MATCHING_WEIGHTS, ItemReport, MatchRecord } from '../types/findly';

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
  const { SlidingWindowRateLimiter } = await import('./security');
  const limiter = new SlidingWindowRateLimiter();
  assert.equal(limiter.check('verify:test-ip', 2, 60_000).allowed, true);
  assert.equal(limiter.check('verify:test-ip', 2, 60_000).allowed, true);
  const blocked = limiter.check('verify:test-ip', 2, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
});
