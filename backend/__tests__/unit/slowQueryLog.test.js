'use strict';

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const { EventEmitter } = require('events');
const { logger } = require('../../utils/logger');
const { watchSlowQueries } = require('../../config/db');

function fakeConnection() {
  const client = new EventEmitter();
  return { client, connection: { getClient: () => client } };
}

beforeEach(() => jest.clearAllMocks());

test('logs a slow command with collection and duration, never the filter', () => {
  const { client, connection } = fakeConnection();
  watchSlowQueries(connection, 500);
  client.emit('commandStarted', { requestId: 1, commandName: 'find', command: { find: 'trades', filter: { email: 'a@b.c' } } });
  client.emit('commandSucceeded', { requestId: 1, duration: 812.4 });
  expect(logger.warn).toHaveBeenCalledWith('MONGO_SLOW_QUERY', { command: 'find', collection: 'trades', durationMs: 812, failed: false });
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('a@b.c');
});

test('ignores fast commands and handshake noise', () => {
  const { client, connection } = fakeConnection();
  watchSlowQueries(connection, 500);
  client.emit('commandStarted', { requestId: 2, commandName: 'find', command: { find: 'users' } });
  client.emit('commandSucceeded', { requestId: 2, duration: 20 });
  client.emit('commandStarted', { requestId: 3, commandName: 'hello', command: { hello: 1 } });
  client.emit('commandSucceeded', { requestId: 3, duration: 9000 });
  expect(logger.warn).not.toHaveBeenCalled();
});

test('off when the threshold is 0', () => {
  const { client, connection } = fakeConnection();
  watchSlowQueries(connection, 0);
  expect(client.listenerCount('commandStarted')).toBe(0);
});
