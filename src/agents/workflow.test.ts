import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgentNotification,
  confirmHandoverByParty,
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
  proposeHandoverState,
} from './matchingEngine';
import { DEFAULT_MATCHING_WEIGHTS, MatchRecord } from '../types/findly';
import { normalizePercentageScore } from './geminiServerAgents';

function makeMatch(overrides: Partial<MatchRecord>): MatchRecord {
  return {
    id: 'match_1',
    lostReportId: 'lost_1',
    foundReportId: 'found_1',
    lostOwnerId: 'claimant_1',
    foundOwnerId: 'finder_1',
    overallScore: 86,
    imageScore: 90,
    descriptionScore: 82,
    locationScore: 88,
    timeScore: 84,
    weightsUsed: DEFAULT_MATCHING_WEIGHTS,
    explanation: 'Strong weighted match across visual, description, location, and time.',
    contributingFactors: [],
    cautionFlags: [],
    status: 'Verified',
    flaggedSuspicious: false,
    claimantConfirmed: false,
    finderConfirmed: false,
    createdAt: '2026-12-09T12:00:00.000Z',
    updatedAt: '2026-12-09T12:00:00.000Z',
    ...overrides,
  };
}

test('Agent 5 generates verification questions without leaking secret text', () => {
  const secret = 'Orange climbing carabiner keychain, teal inner lining, graphing calculator inside front pocket.';
  const questions = generateSafeVerificationQuestionsFallback('Bags', secret);
  assert.equal(questions.length, 3);
  for (const q of questions) {
    assert.ok(!q.prompt.toLowerCase().includes('carabiner'));
    assert.ok(!q.prompt.toLowerCase().includes('teal'));
    assert.ok(!q.prompt.toLowerCase().includes('calculator'));
  }
});

test('Agent 5 evaluates accurate answers positively, flags vague answers for human review, and rejects mismatches', () => {
  const secret = 'Orange carabiner keychain attached to side loop, teal inner lining, TI-84 calculator in front pocket.';

  const good = evaluateVerificationDeterministic(
    ['TI-84 graphing calculator in front pocket', 'Orange climbing carabiner keychain on side', 'Teal lining inside'],
    secret,
    false
  );
  assert.equal(good.status, 'Verification Successful');
  assert.equal(good.flaggedInconsistency, false);

  const suspicious = evaluateVerificationDeterministic(
    ['I forgot maybe everything inside', 'not sure just give it back', 'idk'],
    secret,
    false
  );
  assert.equal(suspicious.status, 'Manual Review Required');
  assert.equal(suspicious.flaggedInconsistency, true);
  assert.equal(suspicious.requiresHumanReview, true);

  const wrong = evaluateVerificationDeterministic(
    ['Red umbrella and soccer cleats', 'No keychain at all', 'Bright yellow striped lining'],
    secret,
    false
  );
  assert.equal(wrong.status, 'Verification Failed');
});

test('Agent 6 creates non-leaking notifications for lifecycle stages', () => {
  const notif = buildAgentNotification({
    id: 'n1',
    userId: 'u1',
    type: 'potential_match',
    itemName: 'Black Laptop Backpack',
    relatedMatchId: 'm1',
    matchScore: 88,
  });
  assert.equal(notif.read, false);
  assert.match(notif.message, /88%/);
  assert.match(notif.message, /ownership verification/i);
});

test('Agent 7 requires verification before handover and requires both parties before marking Recovered', () => {
  const unverified = makeMatch({ status: 'Potential Match' });
  assert.throws(() =>
    proposeHandoverState(unverified, 'Campus Security Desk', 'Today 3:00 PM', 'claimant_1')
  );

  const verified = makeMatch({ status: 'Verified' });
  const scheduled = proposeHandoverState(
    verified,
    'Campus Security Desk (Main Lobby)',
    'Today 4:00 PM',
    'claimant_1'
  );
  assert.equal(scheduled.status, 'Handover Scheduled');

  const afterClaimant = confirmHandoverByParty(scheduled, 'claimant');
  assert.equal(afterClaimant.fullyRecovered, false);
  assert.equal(afterClaimant.updatedMatch.status, 'Handover Scheduled');

  const afterBoth = confirmHandoverByParty(afterClaimant.updatedMatch, 'finder');
  assert.equal(afterBoth.fullyRecovered, true);
  assert.equal(afterBoth.updatedMatch.status, 'Recovered');
});

test('Agent 5 normalizes 0-1 decimal scores and clamps percentages to 0-100', () => {
  assert.equal(normalizePercentageScore(1, 50), 100);
  assert.equal(normalizePercentageScore(0.92, 50), 92);
  assert.equal(normalizePercentageScore(0, 50), 0);
  assert.equal(normalizePercentageScore(88, 50), 88);
  assert.equal(normalizePercentageScore(115, 50), 100);
  assert.equal(normalizePercentageScore(-10, 50), 0);
  assert.equal(normalizePercentageScore(Number.NaN, 74), 74);
  assert.equal(normalizePercentageScore('not-a-number', 63), 63);
});
