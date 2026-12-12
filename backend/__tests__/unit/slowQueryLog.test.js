'use strict';

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const { logger } = require('../../utils/logger');
const { watchSlowQueries } = require('../../config/db');

// A stand-in for mongoose's Query/Aggregate prototypes, so no database is needed.
function fakeMongoose(delayMs, { fail = false } = {}) {
  const run = () => new Promise((resolve, reject) => setTimeout(() => (fail ? reject(new Error('boom')) : resolve(['row'])), delayMs));
  function Query() { this.op = 'find'; this.mongooseCollection = { name: 'trades' }; this._conditions = { email: 'a@b.c' }; }
  Query.prototype.exec = run;
  function Aggregate() { this._model = { collection: { name: 'users' } }; }
  Aggregate.prototype.exec = run;
  return { Query, Aggregate };
}

let unwatch = () => {};
beforeEach(() => jest.clearAllMocks());
afterEach(() => unwatch());

test('logs a slow query with operation, collection and duration, never the filter', async () => {
  const m = fakeMongoose(40);
  unwatch = watchSlowQueries(10, { m });
  await expect(new m.Query().exec()).resolves.toEqual(['row']);
  expect(logger.warn).toHaveBeenCalledWith('MONGO_SLOW_QUERY', expect.objectContaining({ command: 'find', collection: 'trades', failed: false }));
  expect(logger.warn.mock.calls[0][1].durationMs).toBeGreaterThanOrEqual(10);
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('a@b.c');
});

test('logs slow aggregations and failed queries, and still throws', async () => {
  const m = fakeMongoose(40, { fail: true });
  unwatch = watchSlowQueries(10, { m });
  await expect(new m.Aggregate().exec()).rejects.toThrow('boom');
  expect(logger.warn).toHaveBeenCalledWith('MONGO_SLOW_QUERY', expect.objectContaining({ command: 'aggregate', collection: 'users', failed: true }));
});

test('fast queries are not logged', async () => {
  const m = fakeMongoose(0);
  unwatch = watchSlowQueries(1000, { m });
  await new m.Query().exec();
  expect(logger.warn).not.toHaveBeenCalled();
});

test('off when the threshold is 0, and never wraps twice', () => {
  const m = fakeMongoose(0);
  const original = m.Query.prototype.exec;
  watchSlowQueries(0, { m });
  expect(m.Query.prototype.exec).toBe(original);
  unwatch = watchSlowQueries(10, { m });
  const wrapped = m.Query.prototype.exec;
  watchSlowQueries(10, { m });
  expect(m.Query.prototype.exec).toBe(wrapped);
  unwatch();
  expect(m.Query.prototype.exec).toBe(original);
});
