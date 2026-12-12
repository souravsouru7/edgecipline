const mongoose = require("mongoose");

// Plain Number fields accept Infinity/-Infinity with no error -- a bad OCR
// read or client bug could silently save it and corrupt every downstream
// aggregate (totals, averages, equity curves) built from these fields.
const FINITE_NUMBER = {
  type: Number,
  validate: {
    validator: (v) => v == null || Number.isFinite(v),
    message: "{PATH} must be a finite number",
  },
};

/**
 * Indian Market — Options (F&O) trades (NSE/BSE).
 */
const indianTradeSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    // Display symbol e.g. "NIFTY 26000 CE" or "BANKNIFTY 47000 PE"
    pair: {
      type: String,
      required: true
    },

    // Underlying: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, or stock symbol
    underlying: {
      type: String,
      default: ""
    },

    type: {
      type: String,
      enum: ["BUY", "SELL"],
      required: true
    },

    // Option type: Call or Put. "" is a real state — an EQUITY trade has no
    // option type. This must NOT default to "CE": indianTradeController
    // deletes the key for equity trades, but a default silently puts it back,
    // so every equity trade lands in the analytics `byOptionType` CE bucket.
    // Option trades always set CE/PE explicitly before save.
    optionType: {
      type: String,
      enum: ["CE", "PE", ""],
      default: ""
    },

    // Premium (entry/exit in ₹ per share or per unit)
    entryPrice: FINITE_NUMBER,
    exitPrice: FINITE_NUMBER,
    stopLoss: FINITE_NUMBER,
    takeProfit: FINITE_NUMBER,
    profit: FINITE_NUMBER,

    strategy: String,
    session: String,
    tradeDate: {
      type: Date,
      default: null
    },
    // Materialized tradeDate/createdAt fallback used by indexed list queries.
    effectiveTradeDate: {
      type: Date,
      default: Date.now,
    },
    notes: { type: String, maxlength: 2000 },

    riskRewardRatio: { type: String, enum: ["1:1", "1:1.5", "1:2", "1:3", "1:4", "1:5", "custom", ""], default: "" },
    riskRewardCustom: { type: String, default: "" },
    screenshot: { type: String, default: "" },

    // Trade evidence images (multi-image gallery). Up to 20 per trade.
    tradeImages: {
      type: [
        new mongoose.Schema(
          {
            url:          { type: String, required: true },
            publicId:     { type: String, default: "" },
            fileName:     { type: String, default: "", maxlength: 200 },
            uploadedAt:   { type: Date,   default: Date.now },
            order:        { type: Number, default: 0 },
            size:         { type: Number, default: 0 },
            thumbnailUrl: { type: String, default: "" },
            mediumUrl:    { type: String, default: "" },
          },
          { _id: false }
        ),
      ],
      default: [],
      validate: {
        validator(arr) { return Array.isArray(arr) && arr.length <= 20; },
        message: "tradeImages cannot exceed 20 items",
      },
    },

    segment: { type: String, enum: ["F&O", "EQUITY", ""], default: "F&O" },
    instrumentType: { type: String, enum: ["OPTION", "EQUITY", ""], default: "OPTION" },

    // Equity intraday fields (populated when instrumentType === "EQUITY")
    stockSymbol: { type: String, default: "" },   // NSE/BSE ticker e.g. RELIANCE, TCS
    exchange: { type: String, enum: ["NSE", "BSE", ""], default: "NSE" },
    sharesQty: { ...FINITE_NUMBER, default: null },    // actual shares (not lots)
    sector: { type: String, default: "" },         // IT, Banking, Pharma, Auto, etc.

    strikePrice: FINITE_NUMBER,
    expiryDate: Date,
    quantity: FINITE_NUMBER, // number of lots
    lotSize: FINITE_NUMBER,  // e.g. 25 for NIFTY, 15 for BANKNIFTY

    tradeType: {
      type: String,
      enum: ["INTRADAY", "DELIVERY", "SWING", ""],
      default: "INTRADAY"
    },

    brokerage: FINITE_NUMBER,
    sttTaxes: FINITE_NUMBER,

    entryBasis: {
      type: String,
      enum: ["Plan", "Emotion", "Impulsive", "Custom", ""],
      default: "Plan"
    },
    entryBasisCustom: { type: String, default: "" },

    // Journal: setup/pattern, mistake tag, one-line lesson
    setup: { type: String, default: "" },
    mistakeTag: { type: String, default: "" },
    lesson: { type: String, default: "" },

    // Per-trade setup checklist: rules and how many were followed
    setupRules: {
      type: [
        {
          label: { type: String, trim: true, maxlength: 100 },
          followed: { type: Boolean, default: false },
        },
      ],
      validate: {
        validator(arr) { return arr.length <= 20; },
        message: "setupRules cannot have more than 20 items",
      },
    },

    setupScore: {
      // 0–100 percentage of rules followed for this trade
      type: Number,
      default: null
    },

    // ── Quick log (logged in seconds from the + sheet) ──
    // "quick": instrument, side, P&L, one emotion and plan yes/no only; the
    // trader can add detail later. "full": the full form or a screenshot.
    logMode: {
      type: String,
      enum: ["full", "quick"],
      default: "full"
    },
    // Did the trader follow their plan on this trade? Discipline, not outcome.
    followedPlan: {
      type: String,
      enum: ["yes", "no", ""],
      default: ""
    },
    // Result in R (multiples of the planned risk), when logged that way.
    rMultiple: {
      type: Number,
      default: null
    },

    // ── Psychology / Emotional Tracking ──
    mood: {
      // 1–5 scale (1 = stressed, 5 = peak focus)
      type: Number,
      min: 1,
      max: 5,
      default: null
    },

    confidence: {
      type: String,
      enum: ["Low", "Medium", "High", "Overconfident", ""],
      default: ""
    },

    emotionalTags: {
      type: [String],
      default: [],
      validate: {
        validator(arr) {
          return arr.length <= 10 && arr.every(tag => typeof tag === "string" && tag.length <= 50);
        },
        message: "emotionalTags must have at most 10 items, each at most 50 characters",
      },
    },

    wouldRetake: {
      type: String,
      enum: ["Yes", "No", ""],
      default: ""
    },

    tradeQuality: {
      type: String,
      enum: ["Great", "Average", "Poor", ""],
      default: ""
    },

    // Screenshot (OCRJob) this trade was saved from, if any.
    ocrJobId: {
      type: String,
      default: "",
    },

    // AI Loss Debrief (Pro and up): 2 lines saved once per losing trade,
    // so reopening the trade never costs another AI call. Absent until made.
    lossDebrief: {
      type: new mongoose.Schema(
        {
          why: { type: String, maxlength: 300 },
          next: { type: String, maxlength: 300 },
          model: { type: String, maxlength: 100 },
          createdAt: { type: Date },
        },
        { _id: false }
      ),
      default: undefined,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    deleteReason: {
      type: String,
      default: "",
      maxlength: 500,
    },
    deletedSource: {
      type: String,
      default: "",
      maxlength: 50,
    }
  },
  { timestamps: true }
);

indianTradeSchema.pre("validate", function syncEffectiveTradeDate() {
  if (this.isModified("tradeDate") || !this.effectiveTradeDate) {
    this.effectiveTradeDate = this.tradeDate || this.createdAt || new Date();
  }
});

// ─── 2026-06 INDEX CLEANUP ──────────────────────────────────────────────────
// Dropped: { user: 1, createdAt: -1 }  — covered by {user:1, instrumentType:1, deletedAt:1, createdAt:-1, _id:-1}
// Dropped: { user: 1, tradeDate: -1 }  — covered by {user:1, instrumentType:1, deletedAt:1, tradeDate:-1, _id:-1}
//
// To remove from production (mongo shell):
//   db.indiantrades.dropIndex("user_1_createdAt_-1")
//   db.indiantrades.dropIndex("user_1_tradeDate_-1")
indianTradeSchema.index({ user: 1, strategy: 1, createdAt: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, createdAt: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, tradeDate: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, createdAt: -1, _id: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, tradeDate: -1, _id: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, tradeDate: 1, createdAt: 1 });
indianTradeSchema.index({ user: 1, deletedAt: 1, createdAt: -1, _id: -1 });
indianTradeSchema.index({ user: 1, deletedAt: 1, tradeDate: -1, _id: -1 });
indianTradeSchema.index({ user: 1, deletedAt: 1, effectiveTradeDate: -1, _id: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, effectiveTradeDate: -1, _id: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, createdAt: -1, _id: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, tradeDate: -1, _id: -1 });
indianTradeSchema.index({ deletedAt: 1 }, { sparse: true });
// Lookups that don't start from a user (crons, image clean-up).
indianTradeSchema.index({ "tradeImages.publicId": 1 }); // utils/assetOwnership stillReferenced
indianTradeSchema.index({ screenshot: 1 });             // OCR retention cron
indianTradeSchema.index({ user: 1, instrumentType: 1, setupScore: 1, tradeDate: 1 });
// Covers checkSetupDisciplineDrop countDocuments — deletedAt filter without instrumentType partition
indianTradeSchema.index({ user: 1, deletedAt: 1, setupScore: 1, tradeDate: 1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, mistakeTag: 1, tradeDate: 1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, strategy: 1, createdAt: -1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, tradeDate: 1, profit: 1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, entryBasis: 1, tradeDate: 1 });
indianTradeSchema.index({ user: 1, instrumentType: 1, deletedAt: 1, "setupRules.followed": 1, "setupRules.label": 1 });

module.exports = mongoose.model("IndianTrade", indianTradeSchema);
