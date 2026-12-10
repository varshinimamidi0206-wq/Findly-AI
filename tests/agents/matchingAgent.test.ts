import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDescriptionDeterministic } from '../../src/agents/descriptionAgent';
import { computeImageSimilarity, normalizeImageIntelligence } from '../../src/agents/imageAgent';
import { compareLocationAndTime } from '../../src/agents/locationTimeAgent';
import {
  computeWeightedMatch,
  detectDuplicateReport,
  rankCandidateMatches,
  validateWeights,
} from '../../src/agents/matchingAgent';
import { DEFAULT_MATCHING_WEIGHTS, ItemReport } from '../../src/types/findly';

function makeReport(overrides: Partial<ItemReport>): ItemReport {
  return {
    id: 'rep_1',
    ownerId: 'user_1',
    ownerName: 'Alex Rivera',
    type: 'lost',
    visibility: 'campus',
    itemName: 'Matte Black Laptop Backpack',
    category: 'Bags',
    description: 'Black nylon backpack with silver zippers and padded laptop sleeve.',
    imageUrl: '/src/assets/images/item_black_backpack_lost_1796884484707.jpg',
    dateOccurred: '2026-12-09',
    timeOccurred: '10:30',
    location: 'Main Library 2nd Floor',
    distinguishingFeatures: 'Silver metal zipper pulls and slight scuff near bottom left corner.',
    contactPreference: 'in_app',
    status: 'Searching',
    flaggedSuspicious: false,
    aiVision: {
      detectedCategory: 'Bags',
      primaryColors: ['black', 'silver'],
      shapeAndForm: 'Structured rectangular nylon backpack',
      visibleBrand: null,
      distinguishingTraits: ['silver zippers', 'front zip pocket', 'mesh side sleeve'],
      imageQuality: 'clear',
      qualityNote: 'Clear daylight photograph.',
      summary: 'Black nylon backpack with silver zippers.',
      source: 'gemini-vision',
    },
    createdAt: '2026-12-09T11:00:00.000Z',
    updatedAt: '2026-12-09T11:00:00.000Z',
    ...overrides,
  };
}

test('Agent 1 normalizes malformed image analysis output and dampens unclear photo scores', () => {
  const normalized = normalizeImageIntelligence(
    {
      detectedCategory: 'InvalidCategory' as unknown as ItemReport['category'],
      primaryColors: ['  NAVY ', ''],
      imageQuality: 'unclear',
      visibleBrand: '   ',
    },
    'Electronics'
  );
  assert.equal(normalized.detectedCategory, 'Electronics');
  assert.deepEqual(normalized.primaryColors, ['navy']);
  assert.equal(normalized.visibleBrand, null);
  assert.equal(normalized.imageQuality, 'unclear');

  const clearLost = makeReport({ id: 'clear_l', type: 'lost' });
  const clearFound = makeReport({ id: 'clear_f', type: 'found', ownerId: 'u2' });
  const unclearFound = makeReport({
    id: 'unclear_f',
    type: 'found',
    ownerId: 'u2',
    aiVision: { ...clearFound.aiVision!, imageQuality: 'unclear' },
  });

  const clearSim = computeImageSimilarity(clearLost, clearFound);
  const unclearSim = computeImageSimilarity(clearLost, unclearFound);
  assert.ok(unclearSim.score < clearSim.score, 'Unclear photo should dampen visual similarity');
  assert.match(unclearSim.reason, /dampened/i);
});

test('Agent 2 understands synonyms across different descriptions of the same object', () => {
  const rucksack = analyzeDescriptionDeterministic(
    'Charcoal Rucksack',
    'Bags',
    'Dark matte bookbag with metallic zip pocket',
    'Scuffed corner'
  );
  assert.ok(rucksack.keywords.includes('backpack'));
  assert.ok(rucksack.keywords.includes('black'));
  assert.ok(rucksack.keywords.includes('zipper'));
});

test('Agent 3 awards high score for same zone & reasonable found delay, penalizes invalid chronology', () => {
  const valid = compareLocationAndTime(
    'Main Library 2nd Floor',
    'Main Library Study Hall',
    '2026-12-09',
    '10:00',
    '2026-12-09',
    '12:30'
  );
  assert.equal(valid.chronologyValid, true);
  assert.ok(valid.locationScore >= 90);
  assert.ok(valid.timeScore >= 90);

  const invalidChronology = compareLocationAndTime(
    'Main Library',
    'Main Library',
    '2026-12-09',
    '18:00',
    '2026-12-08',
    '09:00'
  );
  assert.equal(invalidChronology.chronologyValid, false);
  assert.ok(invalidChronology.timeScore <= 25);

  const missingDate = compareLocationAndTime('Main Library', 'Main Library', '', '', '', '');
  assert.equal(missingDate.timeScore, 40);
});

test('Agent 4 computes exact weighted score (35% image, 30% desc, 20% loc, 15% time) and normalizes custom weights', () => {
  const normalized = validateWeights({ image: 70, description: 60, location: 40, time: 30 });
  assert.ok(Math.abs(normalized.image - 0.35) < 0.001);
  assert.ok(Math.abs(normalized.time - 0.15) < 0.001);

  const lost = makeReport({ id: 'lost_1', type: 'lost' });
  const found = makeReport({
    id: 'found_1',
    ownerId: 'user_2',
    type: 'found',
    itemName: 'Black Nylon Rucksack',
    description: 'Charcoal laptop daypack with silver zipper pulls found near reading tables.',
    dateOccurred: '2026-12-09',
    timeOccurred: '12:00',
    location: 'Campus Security Desk',
    distinguishingFeatures: 'Silver metal zipper pulls and slight scuff near base.',
  });

  const breakdown = computeWeightedMatch(lost, found, DEFAULT_MATCHING_WEIGHTS);
  const expectedExact = Math.round(
    breakdown.imageScore * 0.35 +
      breakdown.descriptionScore * 0.3 +
      breakdown.locationScore * 0.2 +
      breakdown.timeScore * 0.15
  );
  assert.equal(breakdown.overallScore, expectedExact);
  assert.equal(breakdown.isViableMatch, true);
  assert.ok(breakdown.overallScore >= 70);
});

test('Agent 4 handles missing metadata transparently without inflating confidence', () => {
  const incompleteLost = makeReport({
    id: 'inc_l',
    type: 'lost',
    aiVision: undefined,
    dateOccurred: '',
    timeOccurred: '',
  });
  const incompleteFound = makeReport({
    id: 'inc_f',
    ownerId: 'u2',
    type: 'found',
    aiVision: undefined,
    dateOccurred: '',
    timeOccurred: '',
  });
  const breakdown = computeWeightedMatch(incompleteLost, incompleteFound);
  assert.ok(breakdown.overallScore <= 58);
  assert.ok((breakdown.missingSignals ?? []).length >= 2);
  assert.ok(breakdown.cautionFlags.some((f) => /partial data/i.test(f)));
});

test('Agent 4 refuses to declare a match on image similarity alone when other signals conflict', () => {
  const lost = makeReport({
    id: 'lost_conflict',
    type: 'lost',
    category: 'Bags',
    dateOccurred: '2026-12-09',
    timeOccurred: '16:00',
    location: 'North Residence Hall',
  });
  const foundDifferentCategory = makeReport({
    id: 'found_conflict',
    ownerId: 'user_2',
    type: 'found',
    itemName: 'Silver Ultrabook Laptop',
    category: 'Electronics',
    description: 'Aluminum computer found in lecture room.',
    distinguishingFeatures: 'Hexagon sticker on lid',
    dateOccurred: '2026-12-01',
    timeOccurred: '08:00',
    location: 'Recreation & Sports Complex',
    aiVision: lost.aiVision, // artificially identical visual profile
  });

  const result = computeWeightedMatch(lost, foundDifferentCategory);
  assert.equal(result.isViableMatch, false);
  assert.ok(result.overallScore <= 48);
  assert.ok(result.cautionFlags.length > 0);
});

test('rankCandidateMatches pre-filters by category, ignores closed/recovered items, and sorts descending', () => {
  const lost = makeReport({ id: 'l_main', type: 'lost', category: 'Bags' });
  const strongFound = makeReport({
    id: 'f_strong',
    ownerId: 'u2',
    type: 'found',
    category: 'Bags',
    dateOccurred: '2026-12-09',
    timeOccurred: '11:15',
    location: 'Main Library',
  });
  const wrongCategoryFound = makeReport({
    id: 'f_wrong_cat',
    ownerId: 'u4',
    type: 'found',
    category: 'Electronics',
  });
  const recoveredFound = makeReport({
    id: 'f_recovered',
    ownerId: 'u3',
    type: 'found',
    category: 'Bags',
    status: 'Recovered',
  });

  const ranked = rankCandidateMatches(lost, [strongFound, wrongCategoryFound, recoveredFound]);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].candidate.id, 'f_strong');
});

test('detectDuplicateReport identifies duplicate active submissions by same owner', () => {
  const existing = [makeReport({ id: 'rep_existing', ownerId: 'u1' })];
  const dup = detectDuplicateReport(
    {
      type: 'lost',
      ownerId: 'u1',
      itemName: 'Matte Black Laptop Backpack',
      category: 'Bags',
      location: 'Main Library 2nd Floor',
      dateOccurred: '2026-12-09',
    },
    existing
  );
  assert.ok(dup);
  assert.equal(dup?.id, 'rep_existing');
});

test('Agent 1 penalizes conflicting visible brands and applies conservative baseline when image metadata is missing', () => {
  const appleLost = makeReport({
    id: 'brand_l',
    type: 'lost',
    category: 'Electronics',
    aiVision: {
      detectedCategory: 'Electronics',
      primaryColors: ['silver'],
      shapeAndForm: 'Thin aluminum laptop',
      visibleBrand: 'Apple',
      distinguishingTraits: ['metallic lid'],
      imageQuality: 'clear',
      qualityNote: 'Clear photo',
      summary: 'Silver Apple laptop',
      source: 'gemini-vision',
    },
  });
  const dellFound = makeReport({
    id: 'brand_f',
    ownerId: 'u2',
    type: 'found',
    category: 'Electronics',
    aiVision: { ...appleLost.aiVision!, visibleBrand: 'Dell' },
  });
  const sameBrandFound = makeReport({
    id: 'brand_same',
    ownerId: 'u2',
    type: 'found',
    category: 'Electronics',
    aiVision: { ...appleLost.aiVision!, visibleBrand: 'Apple' },
  });

  const conflictSim = computeImageSimilarity(appleLost, dellFound);
  const matchingSim = computeImageSimilarity(appleLost, sameBrandFound);
  assert.ok(conflictSim.score < matchingSim.score);
  assert.match(conflictSim.reason, /conflicting visible brands/i);

  const missingVisionSim = computeImageSimilarity(
    makeReport({ id: 'mv_l', type: 'lost', aiVision: undefined }),
    makeReport({ id: 'mv_f', ownerId: 'u2', type: 'found', aiVision: undefined })
  );
  assert.equal(missingVisionSim.score, 42);
});

test('Agent 3 differentiates Campus Security Desk drop-offs, adjacent zones, distant zones, and unmapped locations', () => {
  const deskDrop = compareLocationAndTime(
    'Main Library',
    'Campus Security Desk',
    '2026-12-09',
    '10:00',
    '2026-12-09',
    '12:00'
  );
  assert.ok(deskDrop.locationScore >= 72);
  assert.match(deskDrop.locationReason, /Campus Security Desk/i);

  const adjacent = compareLocationAndTime(
    'Main Library',
    'Central Quad',
    '2026-12-09',
    '10:00',
    '2026-12-09',
    '11:00'
  );
  const distant = compareLocationAndTime(
    'North Residence Hall',
    'Campus Transit Hub',
    '2026-12-09',
    '10:00',
    '2026-12-09',
    '11:00'
  );
  assert.ok(adjacent.locationScore > distant.locationScore);

  const unmapped = compareLocationAndTime(
    'West Annex Courtyard Bench',
    'West Annex Courtyard Fountain',
    '2026-12-09',
    '10:00',
    '2026-12-09',
    '11:00'
  );
  assert.ok(unmapped.locationScore >= 50);
});

