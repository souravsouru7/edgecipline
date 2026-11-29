'use strict';

// Free-tier OCR upload allowance (Step 1B #5): uploads only CHECK the trade
// quota, so a free user who never saves could trigger unlimited paid OCR.

jest.mock('../../models/OCRJob', () => ({ OCRJob: { countDocuments: jest.fn() } }));
jest.mock('../../services/ocrJob.service', () => ({}));
jest.mock('../../queues/ocrQueue', () => ({ ocrQueue: {} }));
jest.mock('../../config/cloudinary', () => ({ uploader: {} }));
jest.mock('../../config/redis', () => ({ isRedisReady: jest.fn(() => true) }));
jest.mock('../../utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const { OCRJob } = require('../../models/OCRJob');
const { logger } = require('../../utils/logger');
const { appConfig } = require('../../config');
const { assertFreeUploadAllowance } = require('../../services/upload.service');

const freeUser = { _id: '507f1f77bcf86cd799439012', role: 'user', subscriptionStatus: 'inactive', subscriptionPlan: 'free' };
const premiumUser = { _id: 'p', role: 'user', subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 86400000) };

function counts({ today = 0, outstanding = 0 }) {
  OCRJob.countDocuments.mockImplementation(async (query) => (query.status ? outstanding : today));
}

describe('free upload allowance', () => {
  const original = { ...appConfig.ai };
  beforeEach(() => {
    jest.clearAllMocks();
    appConfig.ai.freeUploadDailyLimit = 10;
    appConfig.ai.freeUnsavedExtractionLimit = 5;
  });
  afterAll(() => Object.assign(appConfig.ai, original));

  test('provisional defaults ship in observe mode', () => {
    expect(original.freeUploadCapMode).toBe('observe');
    expect(original.freeUploadDailyLimit).toBe(10);
    expect(original.freeUnsavedExtractionLimit).toBe(5);
  });

  test('premium users are untouched (their own 50/day cap applies)', async () => {
    appConfig.ai.freeUploadCapMode = 'enforce';
    await expect(assertFreeUploadAllowance(premiumUser)).resolves.toBeNull();
    expect(OCRJob.countDocuments).not.toHaveBeenCalled();
  });

  test('enforce: under both limits passes', async () => {
    appConfig.ai.freeUploadCapMode = 'enforce';
    counts({ today: 9, outstanding: 4 });
    await expect(assertFreeUploadAllowance(freeUser)).resolves.toBeNull();
  });

  test('enforce: the daily limit returns the shipped 429 UPLOAD_DAILY_LIMIT shape', async () => {
    appConfig.ai.freeUploadCapMode = 'enforce';
    counts({ today: 10, outstanding: 0 });
    await expect(assertFreeUploadAllowance(freeUser)).rejects.toMatchObject({
      statusCode: 429,
      errorCode: 'UPLOAD_DAILY_LIMIT',
      details: { limit: 10, used: 10, reason: 'daily' },
    });
  });

  test('enforce: too many unsaved extractions blocks with the same code', async () => {
    appConfig.ai.freeUploadCapMode = 'enforce';
    counts({ today: 3, outstanding: 5 });
    await expect(assertFreeUploadAllowance(freeUser)).rejects.toMatchObject({
      statusCode: 429,
      errorCode: 'UPLOAD_DAILY_LIMIT',
      details: { reason: 'unsaved', limit: 5, used: 5 },
    });
  });

  test('daily count excludes system failures; outstanding counts in-flight and unsaved jobs', async () => {
    appConfig.ai.freeUploadCapMode = 'enforce';
    counts({});
    await assertFreeUploadAllowance(freeUser);
    const queries = OCRJob.countDocuments.mock.calls.map((c) => c[0]);
    expect(queries).toEqual(expect.arrayContaining([
      expect.objectContaining({ user: freeUser._id, failureKind: { $ne: 'system' }, createdAt: expect.any(Object) }),
      { user: freeUser._id, status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] } },
    ]));
  });

  test('observe (default): never blocks, logs would-block with counts', async () => {
    appConfig.ai.freeUploadCapMode = 'observe';
    counts({ today: 25, outstanding: 9 });
    await expect(assertFreeUploadAllowance(freeUser)).resolves.toEqual(expect.objectContaining({ wouldBlock: true, reason: 'daily' }));
    expect(logger.warn).toHaveBeenCalledWith('FREE_UPLOAD_CAP_WOULD_BLOCK', expect.objectContaining({ usedToday: 25, outstanding: 9 }));
  });

  test('off: no queries at all', async () => {
    appConfig.ai.freeUploadCapMode = 'off';
    await expect(assertFreeUploadAllowance(freeUser)).resolves.toBeNull();
    expect(OCRJob.countDocuments).not.toHaveBeenCalled();
  });
});
