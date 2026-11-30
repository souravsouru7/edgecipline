"use strict";

const mongoose = require("mongoose");

// 30-Day Discipline Programme (build-plan job 27, Elite). Four guided weeks;
// each week is a normal MissionAssignment (recommendedBy "programme"), so the
// existing mission engine tracks it. One ACTIVE programme per user.
const STATUSES = ["active", "completed", "expired", "left"];

const weekSchema = new mongoose.Schema(
  {
    week: { type: Number, required: true, min: 1, max: 4 },
    assignment: { type: mongoose.Schema.Types.ObjectId, ref: "MissionAssignment", required: true },
    unlockedAt: { type: Date, required: true },
  },
  { _id: false }
);

const disciplineProgrammeSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: STATUSES, default: "active" },
    startedAt: { type: Date, required: true },
    // Last day the programme can still be finished (days + grace).
    endsAt: { type: Date, required: true },
    weeks: { type: [weekSchema], default: [] },
    completedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    badge: {
      key: { type: String, default: null },
      label: { type: String, default: null },
      color: { type: String, default: null },
    },
  },
  { timestamps: true }
);

disciplineProgrammeSchema.index({ user: 1, createdAt: -1 });
disciplineProgrammeSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { status: "active" }, name: "one_active_programme" });

module.exports = mongoose.model("DisciplineProgramme", disciplineProgrammeSchema);
module.exports.STATUSES = STATUSES;
