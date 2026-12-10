import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import {
  AuthenticatedRequest,
  hasDangerousKeys,
  isTrustedOrigin,
  requireAdmin,
  requireAuth,
  resolveRequestAuth,
  sanitizeText,
  validateImageBufferMagicBytes,
  validateImageExtension,
} from '../../src/server/security';

function makeMockRequest(headers: Record<string, string>, path = '/api/test'): AuthenticatedRequest {
  const lowered = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    path,
    method: 'POST',
    header: (name: string) => lowered[name.toLowerCase()],
  } as unknown as AuthenticatedRequest;
}

function makeMockResponse(): { res: Response; statusCode: number; body: unknown } {
  const state = { statusCode: 200, body: null as unknown };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    get statusCode() {
      return state.statusCode;
    },
    get body() {
      return state.body;
    },
  };
}

test('resolveRequestAuth authenticates valid scoped demo personas and rejects spoofed UIDs', async () => {
  const { res } = makeMockResponse();

  const studentReq = makeMockRequest({ 'X-Demo-User-Uid': 'demo_student_maya' });
  await resolveRequestAuth(studentReq, res, () => {});
  assert.ok(studentReq.authContext);
  assert.equal(studentReq.authContext.uid, 'demo_student_maya');
  assert.equal(studentReq.authContext.isAdmin, false);
  assert.equal(studentReq.authContext.isDemo, true);

  const adminReq = makeMockRequest({ 'X-Demo-User-Uid': 'demo_admin_campus' });
  await resolveRequestAuth(adminReq, res, () => {});
  assert.ok(adminReq.authContext);
  assert.equal(adminReq.authContext.uid, 'demo_admin_campus');
  assert.equal(adminReq.authContext.isAdmin, true);

  const spoofedReq = makeMockRequest({ 'X-Demo-User-Uid': 'forged_attacker_uid' });
  await resolveRequestAuth(spoofedReq, res, () => {});
  assert.equal(spoofedReq.authContext, undefined);

  const badBearerReq = makeMockRequest({ Authorization: 'Bearer invalid-token' });
  await resolveRequestAuth(badBearerReq, res, () => {});
  assert.equal(badBearerReq.authContext, undefined);
});

test('requireAuth and requireAdmin enforce 401 and 403 authorization boundaries', () => {
  const anonReq = makeMockRequest({});
  const anonMock = makeMockResponse();
  let nextCalled = false;
  requireAuth(anonReq, anonMock.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(anonMock.statusCode, 401);

  const studentReq = makeMockRequest({});
  studentReq.authContext = {
    uid: 'student_1',
    email: 'student@campus.edu',
    isAdmin: false,
    isDemo: false,
    verified: true,
  };
  const studentAdminMock = makeMockResponse();
  requireAdmin(studentReq, studentAdminMock.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(studentAdminMock.statusCode, 403);

  const adminReq = makeMockRequest({});
  adminReq.authContext = {
    uid: 'admin_1',
    email: 'varshinimamidi0206@gmail.com',
    isAdmin: true,
    isDemo: false,
    verified: true,
  };
  const adminMock = makeMockResponse();
  requireAdmin(adminReq, adminMock.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test('sanitizeText and hasDangerousKeys neutralize XSS, control chars, and prototype pollution', () => {
  const dirty = '<script>alert(1)</script><b>Backpack</b> javascript:evil() \u0007 at Library';
  const cleaned = sanitizeText(dirty, 200);
  assert.ok(!cleaned.includes('<script>'));
  assert.ok(!cleaned.includes('<b>'));
  assert.ok(!cleaned.toLowerCase().includes('javascript:'));
  assert.ok(cleaned.includes('Backpack'));
  assert.equal(sanitizeText(null, 50), '');
  assert.equal(sanitizeText('a'.repeat(100), 10).length, 10);

  assert.equal(hasDangerousKeys(JSON.parse('{"__proto__":{"x":1}}')), true);
  assert.equal(hasDangerousKeys({ nested: { constructor: {} } }), true);
  assert.equal(hasDangerousKeys({ safe: { itemName: 'Backpack' } }), false);
});

test('validateImageBufferMagicBytes and validateImageExtension verify JPEG, PNG, and WEBP signatures', () => {
  const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const webpBuf = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  const fakeBuf = Buffer.from('<?xml version="1.0"?><svg></svg>');

  assert.equal(validateImageBufferMagicBytes(jpegBuf, 'image/jpeg'), true);
  assert.equal(validateImageBufferMagicBytes(pngBuf, 'image/png'), true);
  assert.equal(validateImageBufferMagicBytes(webpBuf, 'image/webp'), true);
  assert.equal(validateImageBufferMagicBytes(fakeBuf, 'image/jpeg'), false);
  assert.equal(validateImageBufferMagicBytes(jpegBuf, 'image/png'), false);

  assert.equal(validateImageExtension('backpack.jpg', 'image/jpeg'), true);
  assert.equal(validateImageExtension('backpack.jpeg', 'image/jpeg'), true);
  assert.equal(validateImageExtension('photo.png', 'image/png'), true);
  assert.equal(validateImageExtension('photo.webp', 'image/webp'), true);
  assert.equal(validateImageExtension('photo.svg', 'image/png'), false);
  assert.equal(validateImageExtension('../secret.png', 'image/png'), false);
});

test('isTrustedOrigin permits localhost and Cloud Run origins and blocks untrusted origins', () => {
  assert.equal(isTrustedOrigin(undefined), true);
  assert.equal(isTrustedOrigin('http://localhost:3000'), true);
  assert.equal(isTrustedOrigin('http://127.0.0.1:8080'), true);
  assert.equal(isTrustedOrigin('https://findly-ai-abc.asia-east1.run.app'), true);
  assert.equal(isTrustedOrigin('https://evil.example.com'), false);
  assert.equal(isTrustedOrigin('not-a-valid-url'), false);
});
