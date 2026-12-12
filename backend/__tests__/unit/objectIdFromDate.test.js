"use strict";

const mongoose = require("mongoose");
const { idFromDate } = require("../../utils/objectId");

describe("idFromDate", () => {
  test("an id made at that second is >= the bound, one made a second earlier is not", () => {
    const at = new Date("2026-12-01T10:00:00.000Z");
    const bound = idFromDate(at);
    const same = mongoose.Types.ObjectId.createFromTime(at.getTime() / 1000);
    const earlier = mongoose.Types.ObjectId.createFromTime(at.getTime() / 1000 - 1);
    expect(bound.getTimestamp().toISOString()).toBe(at.toISOString());
    expect(String(same) >= String(bound)).toBe(true);
    expect(String(earlier) < String(bound)).toBe(true);
  });

  test("rounds a mid-second date down so nothing from that second is missed", () => {
    expect(idFromDate(new Date("2026-12-01T10:00:00.900Z")).getTimestamp().toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });
});
