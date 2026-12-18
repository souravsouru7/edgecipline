"use strict";

// MongoDB transactions require a replica set. Production runs on Atlas, which
// always is one; a standalone local mongod cannot start a transaction at all
// and fails with "Transaction numbers are only allowed on a replica set member
// or mongos".
//
// Outside production we therefore degrade to non-transactional writes. Only
// use this for work where that is safe: the body must fail on its first
// database call (nothing written yet) so replaying it without a transaction
// cannot double-apply anything.
//
// In production we NEVER degrade. A transaction failure there is a real fault
// and must surface rather than silently writing without atomicity.

const mongoose = require("mongoose");
const { appConfig } = require("../config");
const { logger } = require("./logger");

function transactionsUnsupported(error) {
  const message = String(error?.message || "");
  return (
    error?.code === 20 ||
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(message) ||
    /Transactions are not supported/i.test(message)
  );
}

const NO_TRANSACTION = Object.freeze({
  session: undefined, // Mongoose ignores .session(undefined)
  degraded: true,
  commit: async () => {},
  abort: async () => {},
  end: async () => {},
});

async function beginTransaction() {
  const session = await mongoose.startSession();
  session.startTransaction();
  return {
    session,
    degraded: false,
    commit: () => session.commitTransaction(),
    abort: () => session.abortTransaction().catch(() => {}),
    end: () => session.endSession(),
  };
}

// startTransaction() itself succeeds on a standalone — the server only
// rejects when the first operation carries the transaction number. So the
// capability can't be probed up front; we attempt the real transaction and
// fall back if that specific failure comes back.
async function runWithOptionalTransaction(run, { logEvent = "TRANSACTION_UNAVAILABLE" } = {}) {
  try {
    return await run(await beginTransaction());
  } catch (error) {
    if (appConfig.env === "production" || !transactionsUnsupported(error)) throw error;
    logger.warn(logEvent, {
      message:
        "MongoDB is not a replica set, so this write is not atomic. Acceptable "
        + "outside production only; run mongod with --replSet to restore atomicity.",
      error: error?.message,
    });
    return run(NO_TRANSACTION);
  }
}

module.exports = { runWithOptionalTransaction, transactionsUnsupported };
