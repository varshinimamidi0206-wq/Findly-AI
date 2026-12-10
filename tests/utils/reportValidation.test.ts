import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_REPORT_IMAGE_BYTES,
  validateImageFileMeta,
  validateReportDraft,
} from '../../src/utils/reportValidation';

test('Lost-item report validation requires itemName, description, date, time, location, distinguishingFeatures, and photo', () => {
  const emptyErrors = validateReportDraft({
    mode: 'lost',
    itemName: '',
    description: 'short',
    dateOccurred: '',
    timeOccurred: '',
    location: 'A',
    distinguishingFeatures: 'no',
    hiddenCharacteristics: '',
    imagePreviewUrl: '',
  });

  assert.ok(emptyErrors.itemName);
  assert.ok(emptyErrors.description);
  assert.ok(emptyErrors.dateOccurred);
  assert.ok(emptyErrors.timeOccurred);
  assert.ok(emptyErrors.location);
  assert.ok(emptyErrors.distinguishingFeatures);
  assert.ok(emptyErrors.image);
  assert.equal(emptyErrors.hiddenCharacteristics, undefined);

  const validErrors = validateReportDraft({
    mode: 'lost',
    itemName: 'Matte Black Laptop Backpack',
    description: 'Black nylon backpack with padded sleeve and two main compartments.',
    dateOccurred: '2026-12-09',
    timeOccurred: '10:15',
    location: 'Main Library 2nd Floor',
    distinguishingFeatures: 'Silver metal zipper pulls and slight corner scuff',
    hiddenCharacteristics: '',
    imagePreviewUrl: 'data:image/png;base64,abc',
  });
  assert.deepEqual(validErrors, {});
});

test('Found-item report validation requires private hidden verification details without requiring public distinguishingFeatures', () => {
  const missingSecret = validateReportDraft({
    mode: 'found',
    itemName: 'Black Nylon Rucksack',
    description: 'Found near study tables on the second floor of Main Library.',
    dateOccurred: '2026-12-09',
    timeOccurred: '12:00',
    location: 'Campus Security Desk',
    distinguishingFeatures: '',
    hiddenCharacteristics: 'short',
    imagePreviewUrl: '/uploads/photo.jpg',
  });
  assert.ok(missingSecret.hiddenCharacteristics);
  assert.equal(missingSecret.distinguishingFeatures, undefined);

  const validFound = validateReportDraft({
    mode: 'found',
    itemName: 'Black Nylon Rucksack',
    description: 'Found near study tables on the second floor of Main Library.',
    dateOccurred: '2026-12-09',
    timeOccurred: '12:00',
    location: 'Campus Security Desk',
    distinguishingFeatures: '',
    hiddenCharacteristics: 'TI-84 calculator inside front pocket and orange carabiner on loop',
    imagePreviewUrl: '/uploads/photo.jpg',
  });
  assert.deepEqual(validFound, {});
});

test('validateImageFileMeta enforces JPEG/PNG/WEBP allowlist and 5 MB limit', () => {
  assert.equal(validateImageFileMeta({ type: 'image/jpeg', size: 1024 }), null);
  assert.equal(validateImageFileMeta({ type: 'image/png', size: 2048 }), null);
  assert.equal(validateImageFileMeta({ type: 'image/webp', size: 4096 }), null);

  assert.match(
    validateImageFileMeta({ type: 'image/svg+xml', size: 512 }) ?? '',
    /JPEG, PNG, or WEBP/i
  );
  assert.match(
    validateImageFileMeta({ type: 'application/pdf', size: 512 }) ?? '',
    /JPEG, PNG, or WEBP/i
  );
  assert.match(
    validateImageFileMeta({ type: 'image/jpeg', size: MAX_REPORT_IMAGE_BYTES + 1 }) ?? '',
    /5 MB/i
  );
});
