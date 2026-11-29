'use strict';

// Cross-user Cloudinary deletion (Step 1B #3), against a real MongoDB.
//
// Attack: plant a victim's publicId on your own trade/setup, then remove it
// (or delete your account) so the server destroys the victim's file.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const UserAsset = require('../../models/UserAsset');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const SetupStrategy = require('../../models/SetupStrategy');
const {
  destroyOwnedImages,
  filterDestroyable,
  recordUserAsset,
  sanitizeImagePublicIds,
} = require('../../utils/assetOwnership');

const victim = new mongoose.Types.ObjectId();
const attacker = new mongoose.Types.ObjectId();

async function tradeWithImages(user, publicIds) {
  // Minimal raw insert: the ownership layer only reads tradeImages.publicId.
  await Trade.collection.insertOne({
    user,
    pair: 'EURUSD',
    tradeImages: publicIds.map((publicId) => ({ url: `https://res.cloudinary.com/x/${publicId}.png`, publicId })),
    createdAt: new Date(),
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});

beforeEach(async () => {
  await Promise.all([
    UserAsset.deleteMany({}),
    Trade.collection.deleteMany({}),
    IndianTrade.collection.deleteMany({}),
    SetupStrategy.collection.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
});

describe('recordUserAsset', () => {
  test('first uploader owns the asset; a second claim never reassigns it', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/v1', folder: 'trades' });
    await recordUserAsset({ userId: attacker, publicId: 'trades/v1', folder: 'trades' });
    const row = await UserAsset.findOne({ publicId: 'trades/v1' }).lean();
    expect(String(row.user)).toBe(String(victim));
  });

  test('no user or id -> nothing recorded', async () => {
    expect(await recordUserAsset({ userId: null, publicId: 'trades/x' })).toBe(false);
    expect(await UserAsset.countDocuments()).toBe(0);
  });
});

describe('sanitizeImagePublicIds (write path)', () => {
  test('a planted foreign publicId keeps its URL but loses the publicId', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/victim-img' });
    await recordUserAsset({ userId: attacker, publicId: 'trades/own-img' });
    const result = await sanitizeImagePublicIds(attacker, [
      { url: 'https://res.cloudinary.com/x/victim.png', publicId: 'trades/victim-img' },
      { url: 'https://res.cloudinary.com/x/own.png', publicId: 'trades/own-img' },
      { url: 'https://res.cloudinary.com/x/legacy.png', publicId: 'trades/unknown-legacy' },
      { url: 'https://res.cloudinary.com/x/nopid.png' },
    ]);
    expect(result.map((i) => i.publicId)).toEqual(['', 'trades/own-img', '', undefined]);
    expect(result[0].url).toBe('https://res.cloudinary.com/x/victim.png');
  });

  test('ids already on the record being edited are kept (shipped apps resend them)', async () => {
    const result = await sanitizeImagePublicIds(victim, [{ url: 'u', publicId: 'trades/pre-ownership-legacy' }], {
      keepPublicIds: ['trades/pre-ownership-legacy'],
    });
    expect(result[0].publicId).toBe('trades/pre-ownership-legacy');
  });
});

describe('filterDestroyable (destroy path)', () => {
  test('attacker removing a planted victim id: refused (owned by another user)', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/victim-img' });
    const { allowed, refused } = await filterDestroyable(attacker, ['trades/victim-img']);
    expect(allowed).toEqual([]);
    expect(refused).toEqual([{ publicId: 'trades/victim-img', reason: 'owned_by_another_user' }]);
  });

  test('legacy (unrecorded) id still referenced by the victim\'s trade: refused', async () => {
    await tradeWithImages(victim, ['trades/legacy-victim']);
    const { allowed, refused } = await filterDestroyable(attacker, ['trades/legacy-victim']);
    expect(allowed).toEqual([]);
    expect(refused[0].reason).toBe('still_referenced');
  });

  test('ids outside the trade/setup folders (e.g. an email logo) are never destroyable', async () => {
    const { allowed, refused } = await filterDestroyable(attacker, ['branding/email-logo', 'support-attachments/x']);
    expect(allowed).toEqual([]);
    expect(refused.every((r) => r.reason === 'outside_allowed_folders')).toBe(true);
  });

  test('a user removing their own image that nothing else references: allowed', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trade-evidence/mine' });
    const { allowed } = await filterDestroyable(victim, ['trade-evidence/mine']);
    expect(allowed).toEqual(['trade-evidence/mine']);
  });

  test('own image still used by another of the user\'s trades or setups: kept', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/shared-mine' });
    await tradeWithImages(victim, ['trades/shared-mine']);
    expect((await filterDestroyable(victim, ['trades/shared-mine'])).allowed).toEqual([]);

    await recordUserAsset({ userId: victim, publicId: 'setup-references/ref' });
    await SetupStrategy.collection.insertOne({ user: victim, marketType: 'Forex', name: 'A', referenceImages: [{ url: 'u', publicId: 'setup-references/ref' }] });
    expect((await filterDestroyable(victim, ['setup-references/ref'])).allowed).toEqual([]);
  });

  test('legacy unreferenced own image (pre-ownership upload): allowed', async () => {
    const { allowed } = await filterDestroyable(victim, ['trades/old-unrecorded']);
    expect(allowed).toEqual(['trades/old-unrecorded']);
  });

  test('Indian trades count as references too', async () => {
    await IndianTrade.collection.insertOne({ user: victim, tradeImages: [{ url: 'u', publicId: 'trades/indian-ref' }] });
    expect((await filterDestroyable(attacker, ['trades/indian-ref'])).allowed).toEqual([]);
  });
});

describe('destroyOwnedImages', () => {
  test('destroys only allowed ids and drops their ownership rows', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/victim-img' });
    await recordUserAsset({ userId: attacker, publicId: 'trades/own-img' });
    const destroyFn = jest.fn().mockResolvedValue({ destroyed: 1, failed: 0 });

    const result = await destroyOwnedImages(attacker, ['trades/victim-img', 'trades/own-img'], destroyFn);

    expect(destroyFn).toHaveBeenCalledWith(['trades/own-img']);
    expect(result).toEqual({ destroyed: 1, failed: 0, refused: 1 });
    expect(await UserAsset.exists({ publicId: 'trades/own-img' })).toBeNull();
    expect(await UserAsset.exists({ publicId: 'trades/victim-img' })).not.toBeNull();
  });

  test('nothing allowed -> destroy function never called', async () => {
    await recordUserAsset({ userId: victim, publicId: 'trades/victim-img' });
    const destroyFn = jest.fn();
    await destroyOwnedImages(attacker, ['trades/victim-img'], destroyFn);
    expect(destroyFn).not.toHaveBeenCalled();
  });
});

describe('backfillUserAssets planning', () => {
  const { collectReferences, planAttribution } = require('../../scripts/backfillUserAssets');

  test('attributes ids referenced by exactly one user; shared ids go to review', () => {
    const refs = new Map();
    collectReferences([
      { user: 'v', tradeImages: [{ publicId: 'trades/a' }, { publicId: 'trades/shared' }] },
      { user: 'v', tradeImages: [{ publicId: 'trades/a' }] },
      { user: 'x', tradeImages: [{ publicId: 'trades/shared' }, { publicId: '' }] },
    ], 'tradeImages', refs);
    collectReferences([{ user: 'x', referenceImages: [{ publicId: 'setup-references/r' }] }], 'referenceImages', refs);

    const { attribute, shared } = planAttribution(refs);
    expect(attribute).toEqual(expect.arrayContaining([
      { publicId: 'trades/a', user: 'v' },
      { publicId: 'setup-references/r', user: 'x' },
    ]));
    expect(shared).toEqual([{ publicId: 'trades/shared', users: ['v', 'x'] }]);
  });
});
