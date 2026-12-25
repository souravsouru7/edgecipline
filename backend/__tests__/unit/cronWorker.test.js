"use strict";

// The scheduled jobs live in their own process in production. These checks keep
// the move honest: every job file is started, each once, and only in one place.

const fs = require("fs");
const path = require("path");

const mockSchedule = jest.fn(() => ({ stop: jest.fn() }));
jest.mock("node-cron", () => ({
  schedule: (...args) => mockSchedule(...args),
  validate: () => true,
  getTasks: () => new Map(mockSchedule.mock.calls.map((_, i) => [i, { stop() {} }])),
}));
jest.mock("../../config/db", () => jest.fn(async () => {}));
jest.mock("../../config/redis", () => ({
  client: { status: "end", on() {}, quit: async () => {} },
  bullmqConnection: { status: "end", on() {} },
  connectRedis: jest.fn(async () => {}),
  isRedisReady: () => false,
  isRedisWriteAvailable: () => false,
  markRedisWriteFailure: () => false,
}));
jest.mock("bullmq", () => {
  class Fake { on() {} add() {} close() {} }
  return { Queue: Fake, Worker: Fake, QueueEvents: Fake, UnrecoverableError: Error };
});
jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const backend = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(backend, file), "utf8");
const jobFiles = fs.readdirSync(path.join(backend, "jobs")).filter((f) => f.endsWith("Cron.js"));

describe("scheduled jobs", () => {
  test("jobs/index.js starts every job file", () => {
    const index = read("jobs/index.js");
    for (const file of jobFiles) {
      const match = index.match(new RegExp(`const \\{ (\\w+) \\} = require\\("\\./${file.replace(".js", "")}"\\)`));
      expect({ file, imported: Boolean(match) }).toEqual({ file, imported: true });
      expect(index.split(`  ${match[1]}();`)).toHaveLength(2);
    }
  });

  test("every job takes a lock", () => {
    for (const file of jobFiles) {
      const locked = /withCronLock\(|acquireLock\(|runLocalTimeJob\(/.test(read(`jobs/${file}`));
      expect({ file, locked }).toEqual({ file, locked: true });
    }
  });

  test("the cron worker connects, then schedules each job", async () => {
    const listeners = ["SIGINT", "SIGTERM", "uncaughtException", "unhandledRejection"].map((e) => [e, process.listeners(e)]);
    try {
      await require("../../workers/cronWorker").startCronWorker();
      expect(require("../../config/db")).toHaveBeenCalledTimes(1);
      // The mission job registers two schedules (evening check, morning reminder).
      expect(mockSchedule).toHaveBeenCalledTimes(jobFiles.length + 1);
    } finally {
      for (const [event, before] of listeners) {
        process.listeners(event).filter((l) => !before.includes(l)).forEach((l) => process.removeListener(event, l));
      }
    }
  });

  test("production runs the jobs in the cron worker and not in the API", () => {
    const { apps } = require("../../ecosystem.config.js");
    const api = apps.find((a) => a.script === "./server.js");
    const worker = apps.filter((a) => a.script === "./workers/cronWorker.js");
    expect(api.env.ENABLE_EMBEDDED_CRONS).toBe("false");
    expect(worker).toHaveLength(1);
    expect(worker[0].instances).toBe(1);
    expect(read("server.js")).toMatch(/if \(appConfig\.embeddedCronsEnabled\) startAllCrons\(\);/);
  });
});
