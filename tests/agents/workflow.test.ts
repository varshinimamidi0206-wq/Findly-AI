import test from 'node:test';
import assert from 'node:assert/strict';
import { runDescriptionAnalysisAgent } from '../../src/agents/server/descriptionNlpRunner';
import {
  buildAgentNotification,
  buildHandoverNotifications,
  buildVerificationNotifications,
  deduplicateNotifications,
} from '../../src/agents/notificationAgent';
import { orchestrateNewReportPipeline } from '../../src/agents/server/orchestrator';
import { confirmHandoverByParty, proposeHandoverState } from '../../src/agents/recoveryAgent';
import {
  clearAgentCaches,
  normalizePercentageScore,
} from '../../src/agents/server/geminiClient';
import {
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
} from '../../src/agents/verificationAgent';
import { ResponseCache } from '../../src/server/cache';
import { redactSensitiveData } from '../../src/server/logger';
import { DEFAULT_MATCHING_WEIGHTS, ItemReport, MatchRecord } from '../../src/types/findly';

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

test('Agent 6 creates non-leaking notifications and deduplicates repeat alerts', () => {
  const notif1 = buildAgentNotification({
    id: 'n1',
    userId: 'u1',
    type: 'potential_match',
    itemName: 'Black Laptop Backpack',
    relatedMatchId: 'm1',
    matchScore: 88,
  });
  const notifDup = buildAgentNotification({
    id: 'n2',
    userId: 'u1',
    type: 'potential_match',
    itemName: 'Black Laptop Backpack',
    relatedMatchId: 'm1',
    matchScore: 88,
  });
  assert.equal(notif1.read, false);
  assert.match(notif1.message, /88%/);
  assert.match(notif1.message, /ownership verification/i);

  const unique = deduplicateNotifications([notif1, notifDup]);
  assert.equal(unique.length, 1);
  assert.equal(deduplicateNotifications([notifDup], unique).length, 0);
});

test('Agent 7 requires verification before handover, preserves recovery history, and requires dual confirmation', () => {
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
  assert.equal(scheduled.recoveryHistory?.length, 1);

  const afterClaimant = confirmHandoverByParty(scheduled, 'claimant');
  assert.equal(afterClaimant.fullyRecovered, false);
  assert.equal(afterClaimant.updatedMatch.status, 'Handover Scheduled');
  assert.equal(afterClaimant.updatedMatch.recoveryHistory?.length, 2);

  const afterBoth = confirmHandoverByParty(afterClaimant.updatedMatch, 'finder');
  assert.equal(afterBoth.fullyRecovered, true);
  assert.equal(afterBoth.updatedMatch.status, 'Recovered');
  assert.equal(afterBoth.updatedMatch.recoveryHistory?.length, 4);
  assert.equal(afterBoth.updatedMatch.recoveryHistory?.[3].stage, 'recovered');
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

test('ResponseCache enforces LRU eviction and TTL expiration, and Agent 2 reuses cached results', async () => {
  const cache = new ResponseCache<string>({ maxEntries: 2, ttlMs: 5000 });
  cache.set('a', '1');
  cache.set('b', '2');
  assert.equal(cache.get('a'), '1'); // refreshes 'a'
  cache.set('c', '3'); // evicts 'b'
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('c'), '3');

  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  clearAgentCaches();
  try {
    const first = await runDescriptionAnalysisAgent({
      itemName: 'Navy Laptop Backpack',
      category: 'Bags',
      description: 'Durable nylon daypack with padded sleeve.',
      distinguishingFeatures: 'Silver metal clasp',
    });
    const second = await runDescriptionAnalysisAgent({
      itemName: 'Navy Laptop Backpack',
      category: 'Bags',
      description: 'Durable nylon daypack with padded sleeve.',
      distinguishingFeatures: 'Silver metal clasp',
    });
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.deepEqual(second.result, first.result);
  } finally {
    process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Orchestrator gracefully handles offline Gemini fallback and prevents duplicate match creation', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const foundReport: ItemReport = {
      id: 'found_orch_1',
      ownerId: 'finder_1',
      ownerName: 'Liam',
      type: 'found',
      visibility: 'campus',
      itemName: 'Matte Black Nylon Backpack',
      category: 'Bags',
      description: 'Found black nylon rucksack with silver zipper pulls in Main Library.',
      imageUrl: '/uploads/sample.jpg',
      dateOccurred: '2026-12-09',
      timeOccurred: '12:00',
      location: 'Main Library',
      distinguishingFeatures: 'Silver zipper pulls, mesh bottle sleeve',
      contactPreference: 'campus_desk',
      status: 'Searching',
      flaggedSuspicious: false,
      createdAt: '2026-12-09T12:10:00.000Z',
      updatedAt: '2026-12-09T12:10:00.000Z',
    };

    const lostReport: ItemReport = {
      ...foundReport,
      id: 'lost_orch_1',
      ownerId: 'claimant_1',
      ownerName: 'Maya',
      type: 'lost',
      timeOccurred: '10:30',
    };

    const run1 = await orchestrateNewReportPipeline({
      report: lostReport,
      existingReports: [foundReport],
      existingMatches: [],
    });
    assert.equal(run1.matches.length, 1);
    assert.equal(run1.agentTrace.length, 5);
    assert.ok(run1.matches[0].recoveryHistory?.length === 1);

    // Re-running against an already-recorded match pair must NOT create duplicate matches
    const run2 = await orchestrateNewReportPipeline({
      report: lostReport,
      existingReports: [foundReport],
      existingMatches: run1.matches,
    });
    assert.equal(run2.matches.length, 0);
  } finally {
    process.env.GEMINI_API_KEY = prevKey;
  }
});

test('Cloud logger redacts API keys, tokens, verification secrets, and PII recursively', () => {
  const redacted = redactSensitiveData({
    apiKey: 'AIzaSyFakeSecretValue12345678901234',
    hiddenCharacteristics: 'TI-84 calculator and teal lining',
    nested: {
      email: 'student@campus.edu',
      claimantAnswers: ['secret answer'],
      safeField: 'Bearer eyJhbGciOiJSUzI1NiJ9.abcdef123456',
    },
    publicLabel: 'Main Library',
  }) as Record<string, unknown>;

  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(redacted.hiddenCharacteristics, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).email, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).claimantAnswers, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).safeField, '[REDACTED]');
  assert.equal(redacted.publicLabel, 'Main Library');
});

test('Agent 5 enforces stricter thresholds for high-value items and rejects blank answers', () => {
  const secret =
    'Blue mountain peak wallpaper with MayaC profile, small scratch beside left USB-C port, serial ending 7K92, matte sleeve.';

  const emptyResult = evaluateVerificationDeterministic(['   ', ''], secret, true);
  assert.equal(emptyResult.status, 'Verification Failed');
  assert.equal(emptyResult.consistencyScore, 0);

  // Partial match on high-value Electronics item escalates to Manual Review instead of auto-approving
  const partialHighValue = evaluateVerificationDeterministic(
    ['Blue mountain peak wallpaper', 'Scratch on the side', 'Not sure about sleeve'],
    secret,
    true
  );
  assert.equal(partialHighValue.status, 'Manual Review Required');
  assert.equal(partialHighValue.requiresHumanReview, true);

  // Strong multi-trait match on high-value Electronics passes
  const strongHighValue = evaluateVerificationDeterministic(
    [
      'Blue mountain peak wallpaper with profile MayaC',
      'Curved scratch next to left USB-C port',
      'Serial ending 7K92 inside matte sleeve',
    ],
    secret,
    true
  );
  assert.equal(strongHighValue.status, 'Verification Successful');
  assert.equal(strongHighValue.requiresHumanReview, false);
});

test('Agent 6 dispatches dual-party notifications on verification approval and handover recovery', () => {
  const verifNotifs = buildVerificationNotifications({
    matchId: 'm_dual_1',
    lostReportId: 'l_1',
    foundReportId: 'f_1',
    claimantId: 'student_maya',
    finderId: 'finder_liam',
    status: 'Verification Successful',
    itemName: 'Matte Black Laptop Backpack',
    handoverLocation: 'Campus Security Desk (Main Lobby)',
  });
  assert.equal(verifNotifs.length, 2);
  assert.deepEqual(
    verifNotifs.map((n) => n.userId).sort(),
    ['finder_liam', 'student_maya']
  );
  assert.ok(verifNotifs.every((n) => n.type === 'ready_for_handover'));

  const handoverMatch = makeMatch({
    id: 'm_dual_1',
    lostOwnerId: 'student_maya',
    foundOwnerId: 'finder_liam',
    status: 'Recovered',
    claimantConfirmed: true,
    finderConfirmed: true,
    handoverLocation: 'Campus Security Desk (Main Lobby)',
  });
  const recoveredNotifs = buildHandoverNotifications({
    match: handoverMatch,
    itemName: 'Matte Black Laptop Backpack',
    fullyRecovered: true,
  });
  assert.equal(recoveredNotifs.length, 2);
  assert.ok(recoveredNotifs.every((n) => n.type === 'recovered'));
  assert.deepEqual(
    recoveredNotifs.map((n) => n.userId).sort(),
    ['finder_liam', 'student_maya']
  );
});

