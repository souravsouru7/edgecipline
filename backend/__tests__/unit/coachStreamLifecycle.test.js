'use strict';

// AI Coach SSE lifecycle (Step 1B #6): the 15s global timeout cut long
// answers mid-stream, and disconnects were never detected, so generation ran
// on and was billed. These tests drive the real controller with a fake
// streaming response.

const { EventEmitter } = require('events');

jest.mock('../../models/CoachConversation', () => ({ updateOne: jest.fn().mockResolvedValue({}) }));
jest.mock('../../models/CoachMessage', () => ({}));
jest.mock('../../services/coachContextService', () => ({}));
jest.mock('../../services/coachPromptService', () => ({}));
jest.mock('../../services/coachQuotaService', () => ({ getQuota: jest.fn().mockResolvedValue({ remaining: 4 }) }));
jest.mock('../../services/coachChatService', () => ({
  ensureConversation: jest.fn(),
  supersedeTurn: jest.fn(),
  enforceAndCountQuota: jest.fn(),
  persistUserMessage: jest.fn(),
  loadHistory: jest.fn(),
  streamCompletion: jest.fn(),
  isRefundable: jest.fn(),
  refundTurn: jest.fn(),
  refundFailedTurn: jest.fn(),
}));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const coachChatService = require('../../services/coachChatService');
const { appConfig } = require('../../config');
const { sendMessage } = require('../../controllers/coachController');

function fakeRes() {
  const res = new EventEmitter();
  res.writableEnded = false;
  res.headersSent = false;
  res.chunks = [];
  res.setHeader = jest.fn();
  res.flushHeaders = jest.fn(() => { res.headersSent = true; });
  res.write = jest.fn((chunk) => { res.chunks.push(String(chunk)); return true; });
  res.end = jest.fn(() => { res.writableEnded = true; res.emit('close'); });
  res.status = jest.fn(() => res);
  res.json = jest.fn();
  return res;
}

function fakeReq() {
  return {
    params: { id: 'conv-1' },
    body: { content: 'Why do I keep losing on Fridays?', stream: true },
    user: { _id: 'user-1' },
    timeoutConfig: { extendTimeout: jest.fn() },
  };
}

describe('coach SSE lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coachChatService.ensureConversation.mockResolvedValue({ _id: 'conv-1' });
    coachChatService.enforceAndCountQuota.mockResolvedValue({ quota: { remaining: 4 } });
    coachChatService.persistUserMessage.mockResolvedValue({ _id: 'um-1' });
    coachChatService.loadHistory.mockResolvedValue([]);
    coachChatService.isRefundable.mockImplementation((code) => ['COACH_CLIENT_DISCONNECTED', 'COACH_BUSY'].includes(code));
  });

  test('extends the request deadline beyond the 15s global timeout before streaming', async () => {
    coachChatService.streamCompletion.mockImplementation(async ({ onChunk }) => { onChunk('ok'); });
    const req = fakeReq();
    await sendMessage(req, fakeRes(), jest.fn());
    expect(req.timeoutConfig.extendTimeout).toHaveBeenCalledWith(appConfig.ai.coachStreamTimeoutMs);
    expect(appConfig.ai.coachStreamTimeoutMs).toBeGreaterThanOrEqual(120000);
  });

  test('a long answer streams to completion and ends with done', async () => {
    coachChatService.streamCompletion.mockImplementation(async ({ onChunk }) => {
      for (const piece of ['Fridays ', 'show ', 'revenge ', 'trades.']) onChunk(piece);
    });
    const res = fakeRes();
    await sendMessage(fakeReq(), res, jest.fn());
    const body = res.chunks.join('');
    expect(body).toContain('event: delta');
    expect(body).toContain('event: done');
    expect(res.end).toHaveBeenCalled();
  });

  test('a client disconnect aborts the upstream stream and refunds the question', async () => {
    const res = fakeRes();
    let observedSignal;
    coachChatService.streamCompletion.mockImplementation(({ signal, onChunk }) => new Promise((resolve, reject) => {
      observedSignal = signal;
      onChunk('partial ');
      signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { errorCode: 'COACH_CLIENT_DISCONNECTED' }));
      });
      // The client goes away mid-answer.
      setImmediate(() => res.emit('close'));
    }));

    await sendMessage(fakeReq(), res, jest.fn());

    expect(observedSignal.aborted).toBe(true);
    expect(coachChatService.refundFailedTurn).toHaveBeenCalledWith({ user: { _id: 'user-1' }, userMessageId: 'um-1', code: 'COACH_CLIENT_DISCONNECTED', geminiCalled: undefined });
    // Nothing is written to a closed connection.
    expect(res.chunks.join('')).not.toContain('event: error');
    expect(res.end).not.toHaveBeenCalled();
  });

  test('a normal end of response does not count as a disconnect', async () => {
    let observedSignal;
    coachChatService.streamCompletion.mockImplementation(async ({ signal, onChunk }) => {
      observedSignal = signal;
      onChunk('done');
    });
    await sendMessage(fakeReq(), fakeRes(), jest.fn());
    expect(observedSignal.aborted).toBe(false);
    expect(coachChatService.refundFailedTurn).not.toHaveBeenCalled();
  });
});
