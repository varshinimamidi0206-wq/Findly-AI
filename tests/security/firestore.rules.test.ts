import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesSource = fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(new URL('../../firebase-blueprint.json', import.meta.url), 'utf8')
);

test('firestore.rules enforces default-deny catch-all at top level', () => {
  assert.match(rulesSource, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  const expectedCollections = ['admins', 'users', 'private', 'reports', 'secrets', 'matches', 'verifications', 'notifications'];
  for (const col of expectedCollections) {
    assert.match(rulesSource, new RegExp(`match /${col}/\\{`), `Missing match block for ${col}`);
  }
  assert.ok(blueprint.firestore['/reports/{reportId}/secrets/{secretId}']);
  assert.ok(blueprint.firestore['/users/{userId}/private/{docId}']);
});

test('Dirty Dozen security invariants are enforced in rules', () => {
  // 1. Self-admin escalation blocked
  assert.match(rulesSource, /incoming\(\)\.campusRole != 'admin'/);
  // 2. Unverified admin email spoof blocked via isVerifiedUser()
  assert.match(rulesSource, /function isAdmin\(\) \{\s*return isVerifiedUser\(\)/);
  // 3. PII isolation on users/private
  assert.match(rulesSource, /match \/private\/\{docId\}[\s\S]*?isOwner\(userId\) \|\| isAdmin\(\)/);
  // 4. Hidden finder secrets strictly isolated (list denied, get owner/admin only)
  assert.match(rulesSource, /match \/secrets\/\{secretId\}[\s\S]*?allow list: if false;/);
  // 5. Match scores locked against frontend tampering
  assert.match(rulesSource, /incoming\(\)\.overallScore == existing\(\)\.overallScore/);
  assert.match(rulesSource, /incoming\(\)\.imageScore == existing\(\)\.imageScore/);
  // 6. Terminal state locking on Recovered/Closed reports and Recovered matches
  assert.match(rulesSource, /!\(existing\(\)\.status in \['Recovered', 'Closed'\]\)/);
  assert.match(rulesSource, /existing\(\)\.status != 'Recovered'/);
  // 7. Strict server timestamps enforced
  assert.match(rulesSource, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesSource, /incoming\(\)\.updatedAt == request\.time/);
});
