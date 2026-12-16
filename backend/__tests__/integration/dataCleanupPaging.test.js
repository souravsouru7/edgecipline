'use strict';

// dataCleanupCron.cleanOldTradeData pages by _id over old trades only:
// old raw text is blanked, recent trades are untouched, and every old trade
// is reached even when there are more than one batch.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../config/cloudinary', () => ({ uploader: { destroy: jest.fn() } }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const { cleanOldTradeData, RETENTION_POLICY, CleanupStats } = require('../../jobs/dataCleanupCron');

const DAY = 86400000;
const user = new mongoose.Types.ObjectId();
const idAt = (msAgo) => mongoose.Types.ObjectId.createFromTime(Math.floor((Date.now() - msAgo) / 1000));

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await Trade.collection.deleteMany({ user });
  await mongoose.disconnect();
});

test('blanks raw text on old trades only, across several batches', async () => {
  const old = Array.from({ length: 5 }, (_, i) => ({
    _id: idAt(30 * DAY + i * 1000), user, createdAt: new Date(Date.now() - 30 * DAY),
    rawOCRText: 'ocr', aiRawResponse: 'ai',
  }));
  const fresh = { _id: idAt(DAY), user, createdAt: new Date(Date.now() - DAY), rawOCRText: 'keep', aiRawResponse: 'keep' };
  await Trade.collection.insertMany([...old, fresh]);

  const prevBatch = RETENTION_POLICY.batchSize;
  RETENTION_POLICY.batchSize = 2; // force 3 batches over the 5 old trades
  try {
    await cleanOldTradeData(new CleanupStats());
  } finally {
    RETENTION_POLICY.batchSize = prevBatch;
  }

  const rows = await Trade.collection.find({ user }).toArray();
  const byId = Object.fromEntries(rows.map((r) => [String(r._id), r]));
  for (const t of old) {
    expect(byId[String(t._id)].rawOCRText).toBe('');
    expect(byId[String(t._id)].aiRawResponse).toBe('');
  }
  expect(byId[String(fresh._id)].rawOCRText).toBe('keep');
  expect(byId[String(fresh._id)].aiRawResponse).toBe('keep');
});
