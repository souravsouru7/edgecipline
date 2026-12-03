const express = require("express");
const request = require("supertest");
const { Writable } = require("stream");

// A real 4x4 PNG, not just a header: the storage engine now decodes every
// upload before it reaches Cloudinary, so a truncated stub would be rejected
// as corrupt and never exercise the Cloudinary failure path under test.
const PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAPoAAAD6AG1e1Jr" +
    "AAAAEElEQVR42mMwTlsFRwzEcQAFwhQxXYGmsgAAAABJRU5ErkJggg==",
  "base64"
);

// `outcomes`: one entry per Cloudinary call, in order. An Error fails that
// call; anything else is the upload result. The last entry repeats.
function loadUploadMiddlewareWithCloudinaryError(...outcomes) {
  jest.resetModules();
  let call = 0;

  jest.doMock("../../config", () => ({
    appConfig: {
      env: "development",
      port: 5000,
      upload: {
        maxFileSizeBytes: 2 * 1024 * 1024,
        maxImagePixels: 50 * 1000 * 1000,
      },
      // upload.middleware builds the support-attachment uploader at module
      // load, so this mock has to carry the same shape the real config does.
      support: {
        maxAttachmentsPerMessage: 5,
        maxAttachmentBytes: 5 * 1024 * 1024,
      },
    },
  }));

  jest.doMock("../../utils/logger", () => ({
    logger: {
      warn: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    },
  }));

  jest.doMock("../../config/cloudinary", () => ({
    uploader: {
      upload_stream: jest.fn((_options, cb) => {
        const writable = new Writable({
          write(_chunk, _encoding, next) {
            next();
          },
        });
        const outcome = outcomes[Math.min(call, outcomes.length - 1)];
        call += 1;
        writable.on("finish", () => (outcome instanceof Error ? cb(outcome) : cb(undefined, outcome)));
        return writable;
      }),
      destroy: jest.fn().mockResolvedValue({ result: "ok" }),
    },
  }));

  jest.doMock("../../utils/assetOwnership", () => ({
    recordUserAsset: jest.fn().mockResolvedValue(undefined),
  }));

  const middleware = require("../../middleware/upload.middleware");
  middleware.cloudinaryCalls = () => call;
  return middleware;
}

function cloudinaryTimeout() {
  return Object.assign(new Error("Request Timeout"), { http_code: 499, name: "TimeoutError" });
}

const UPLOADED = {
  secure_url: "https://res.cloudinary.com/demo/image/upload/v1/trades/x.png",
  public_id: "trades/x",
  bytes: 100,
  format: "png",
  width: 4,
  height: 4,
};

function screenshotApp(middleware) {
  const app = express();
  app.post(
    "/upload",
    middleware.createUploadMiddleware({ fieldName: "image", folderName: "trades", required: true }),
    (_req, res) => res.status(201).json({ ok: true })
  );
  return app;
}

const postScreenshot = (app) =>
  request(app).post("/upload").attach("image", PNG_BUFFER, { filename: "screenshot.png", contentType: "image/png" });

describe("upload.middleware Cloudinary timeouts", () => {
  afterEach(() => {
    jest.dontMock("../../config");
    jest.dontMock("../../utils/logger");
    jest.dontMock("../../config/cloudinary");
    jest.dontMock("../../utils/assetOwnership");
  });

  test("retries once after a Cloudinary timeout and succeeds", async () => {
    const middleware = loadUploadMiddlewareWithCloudinaryError(cloudinaryTimeout(), UPLOADED);
    const res = await postScreenshot(screenshotApp(middleware));
    expect(res.status).toBe(201);
    expect(middleware.cloudinaryCalls()).toBe(2);
  });

  test("two timeouts give a clear 503, not the raw \"Request Timeout\"", async () => {
    const middleware = loadUploadMiddlewareWithCloudinaryError(cloudinaryTimeout());
    const res = await postScreenshot(screenshotApp(middleware));
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Image storage is temporarily unavailable/);
    expect(res.body.message).not.toMatch(/^Request Timeout$/);
    expect(middleware.cloudinaryCalls()).toBe(2);
  });

  test("does not retry an error that isn't about the connection", async () => {
    const middleware = loadUploadMiddlewareWithCloudinaryError(Object.assign(new Error("Invalid image file"), { http_code: 400 }));
    const res = await postScreenshot(screenshotApp(middleware));
    expect(res.status).toBe(400);
    expect(middleware.cloudinaryCalls()).toBe(1);
  });
});

function cloudinaryDnsError() {
  return Object.assign(new Error("getaddrinfo ENOTFOUND api.cloudinary.com"), {
    code: "ENOTFOUND",
  });
}

describe("upload.middleware Cloudinary DNS failures", () => {
  afterEach(() => {
    jest.dontMock("../../config");
    jest.dontMock("../../utils/logger");
    jest.dontMock("../../config/cloudinary");
  });

  test("returns 503 for trade evidence uploads when Cloudinary DNS fails", async () => {
    const { createMultiUploadMiddleware } = loadUploadMiddlewareWithCloudinaryError(cloudinaryDnsError());
    const app = express();

    app.post(
      "/upload",
      createMultiUploadMiddleware({
        fieldName: "tradeImages",
        maxCount: 20,
        folderName: "trade-evidence",
        fileSizeBytes: 5 * 1024 * 1024,
      }),
      (_req, res) => res.status(201).json({ ok: true })
    );

    const res = await request(app)
      .post("/upload")
      .attach("tradeImages", PNG_BUFFER, {
        filename: "evidence.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Image storage is temporarily unavailable/);
  });

  test("returns 503 for OCR screenshot uploads when Cloudinary DNS fails", async () => {
    const { createUploadMiddleware } = loadUploadMiddlewareWithCloudinaryError(cloudinaryDnsError());
    const app = express();

    app.post(
      "/upload",
      createUploadMiddleware({
        fieldName: "image",
        folderName: "trades",
        required: true,
      }),
      (_req, res) => res.status(201).json({ ok: true })
    );

    const res = await request(app)
      .post("/upload")
      .attach("image", PNG_BUFFER, {
        filename: "screenshot.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Image storage is temporarily unavailable/);
  });
});
