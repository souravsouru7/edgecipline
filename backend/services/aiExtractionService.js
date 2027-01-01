const { withTimeout, TIMEOUT_CONFIG } = require("../middleware/timeout");
const { logger } = require("../utils/logger");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { appConfig } = require("../config");
const { guardedCall } = require("../utils/geminiCircuit");
const { hedgedGenerate } = require("../utils/geminiHedge");
const { maxOutputFor, modelFor, thinkingFor, withThinking } = require("../utils/geminiConfig");
const { recordAiUsage, readOpenAiUsage } = require("../utils/aiUsage");
const { checkIndianExtraction } = require("../utils/indianExtractionChecks");
const { resolveSymbol } = require("../utils/nseSymbolResolver");
const {
  OPTION: OPTION_KIND,
  EQUITY: EQUITY_KIND,
  classifyIndianRow,
  splitIndianRows,
} = require("../utils/indianRowKind");

// Healthy Gemini extraction calls answer in ~0.3-3s, but about 1 in 4 hangs.
// Rather than wait 45s on a hang, every extraction call is hedged: a backup
// request goes out after HEDGE_AFTER_MS and the whole call gives up at
// GEMINI_EXTRACTION_TIMEOUT_MS (see utils/geminiHedge).
const GEMINI_EXTRACTION_TIMEOUT_MS = appConfig.ai.extractionTimeoutMs || 25_000;
const HEDGE_AFTER_MS = appConfig.ai.hedgeAfterMs || 8_000;
// The compact-prompt retry only starts if at least this much of the caller's
// deadline is left; a retry that can't finish is pure cost.
const MIN_RETRY_WINDOW_MS = 8_000;

function buildBrokerPrompt(basePrompt, brokerHint) {
  const broker = String(brokerHint || "").trim();
  if (!broker) return basePrompt;
  return `${basePrompt}\n\nBROKER-SPECIFIC CONTEXT:\nThis screenshot was detected as ${broker}. Use that broker's visible row/card layout and labels as the primary field map. Do not borrow values from summary widgets, navigation, account balances, or neighboring rows. Return the detected broker in the broker field.`;
}

// Leak Scan only: revenge trades can't be found without the time of each trade.
const TRADE_TIME_RULE = `

ONE EXTRA FIELD FOR EVERY TRADE:
- tradeTime: the time printed for that row as 24-hour "HH:MM" (e.g. "2026.06.11 09:51" => "09:51", "2:05 PM" => "14:05"). If both an open and a close time are printed, use the open time. null if the row shows no time. Never use the phone's status-bar clock and never guess.
Add "tradeTime" to the top-level fields and to every item in "trades".`;

const FOREX_VISION_PROMPT = `You are a trading data extraction specialist analyzing a Forex/CFD broker screenshot.
Return ONLY a single valid JSON object. No markdown, no explanation, no extra text.

MARKET TYPE CHECK — DO THIS FIRST:
If the screenshot is clearly from an Indian stock broker (Zerodha, Upstox, Angel One, Groww, Dhan, Fyers, ICICI Direct, Kotak, Paytm Money, Sharekhan, 5paisa) OR shows Indian F&O/options (CE/PE, strike prices, NIFTY/BANKNIFTY options) OR shows Indian equities (NSE/BSE stock names), return ONLY this JSON and nothing else:
{"error":"WRONG_MARKET_TYPE","detectedMarket":"Indian_Market","message":"This appears to be an Indian market screenshot. Please use the Indian Market upload page."}

FIELD EXTRACTION RULES:
- pair: currency/instrument symbol (e.g. EURUSD, XAUUSD, US30, BTCUSD). Normalize: remove spaces, slashes.
- type: exactly "BUY" or "SELL". Look for: Buy/Sell labels, green/red color indicators, Long/Short labels, B/S abbreviations.
- quantity: lot size or volume (e.g. 0.01, 1.00). Look for: "Lots", "Vol", "Volume", "Size" columns.
- entryPrice: opening price. Look for: "Open", "Entry", "Open Price", "Price" columns.
- exitPrice: closing price. Look for: "Close", "Exit", "Close Price", "Current" columns.
- profit: net P&L in account currency. Look for: "Profit", "P&L", "Net P&L", "Realized P&L" columns. Negative if shown in red or with minus sign.
- stopLoss: SL value. Look for: "S/L", "Stop Loss", "SL" columns.
- takeProfit: TP value. Look for: "T/P", "Take Profit", "TP" columns.
- tradeDate: trade close date if visible; otherwise open date. MetaTrader history rows show close date/time on the right of the symbol row, and "Open:" date/time below. Return YYYY-MM-DD.
- commission: row commission if visible. Keep negative sign.
- swap: row swap if visible.
- broker: platform name visible in logo or title (MetaTrader 4, MetaTrader 5, cTrader, TradingView, etc.)

METATRADER HISTORY RULES:
- In MT4/MT5 History > Positions, each block starts with a symbol row like "GBPJPY.x, buy 0.90" or "EURUSD.x, sell 0.40".
- The price line directly below the symbol row is "entry -> exit". Do not convert JPY pairs to GBP/USD-style decimals.
- The red value at the right of that same row is that row's profit, not the summary Profit at the top.
- S/L, T/P, Open, Swap, and Commission values below belong only to the current block.

NUMBER FORMAT: Return raw numbers only. Remove currency symbols ($, €, £). Profit is negative if the trade is a loss.

MULTI-TRADE: If MULTIPLE trade rows are visible on screen, extract ALL of them into a "trades" array. Set top-level fields to the first trade. EVERY VISIBLE ROW = ONE SEPARATE TRADE — do not skip any row.

SINGLE TRADE EXAMPLE:
JSON: {"pair":"EURUSD","type":"BUY","quantity":0.01,"entryPrice":1.08500,"exitPrice":1.09000,"profit":50.00,"stopLoss":1.08000,"takeProfit":1.09500,"tradeDate":"2026-06-11","commission":-2.00,"swap":0.00,"broker":"MetaTrader 5"}

MULTI-TRADE EXAMPLE (2 rows visible):
JSON: {"pair":"GBPJPY.x","type":"BUY","quantity":0.90,"entryPrice":214.832,"exitPrice":214.802,"profit":-16.82,"stopLoss":214.753,"takeProfit":215.015,"tradeDate":"2026-06-11","commission":-4.50,"swap":0.00,"broker":"MetaTrader 5","trades":[{"pair":"GBPJPY.x","type":"BUY","quantity":0.90,"entryPrice":214.832,"exitPrice":214.802,"profit":-16.82,"stopLoss":214.753,"takeProfit":215.015,"tradeDate":"2026-06-11","commission":-4.50,"swap":0.00},{"pair":"EURUSD.x","type":"SELL","quantity":0.40,"entryPrice":1.15315,"exitPrice":1.15430,"profit":-46.00,"stopLoss":1.15427,"takeProfit":1.15050,"tradeDate":"2026-06-11","commission":-2.00,"swap":0.00}]}`;

const INDIAN_VISION_PROMPT = `You are a trading data extraction specialist analyzing an Indian broker screenshot (Zerodha, Upstox, Angel One, Groww, Dhan, Fyers, 5paisa, ICICI Direct, Kotak Neo, Paytm Money, Motilal Oswal, Sharekhan).
Return ONLY a single valid JSON object. No markdown, no explanation, no extra text.

MARKET TYPE CHECK — DO THIS FIRST:
If the screenshot is clearly from a Forex/CFD broker (MetaTrader 4, MetaTrader 5, cTrader, TradingView) OR shows Forex currency pairs (EURUSD, XAUUSD, GBPJPY, USDJPY etc.) OR shows lot sizes / pip values instead of Indian quantities, return ONLY this JSON and nothing else:
{"error":"WRONG_MARKET_TYPE","detectedMarket":"Forex","message":"This appears to be a Forex/MT5 screenshot. Please use the Forex upload page."}

CRITICAL RULES:
1. If this is a POSITIONS / F&O / OPEN POSITIONS screen, IGNORE "TOTAL P&L", index quotes/cards (e.g. the "NIFTY50 23,426.55 +0.42%" ticker strip), tabs, and summary widgets. Extract only the individual position rows. (The total may only go into "screenTotal", never into a row.)
1b. MIXED SCREENS: one screen can list option rows AND plain stock rows together (e.g. "NIFTY 23500 PE" Intraday next to "Waaree Renewables" MTF). Return EVERY row and set "kind" on each: "OPTION" when the row shows a strike or CE/PE/Call/Put/FUT, "EQUITY" for a plain stock. Never drop a stock row. For an EQUITY row set pair=null, strikePrice=null, optionType=null, underlying=null, and fill displayName (stock name exactly as printed), stockSymbol (NSE ticker, or null if unsure), exchange ("NSE"/"BSE"), sharesQty (null if Qty is 0).
2. Never invent a strike price. Use the exact strike visible in each row.
3. Convert option names exactly:
   - "Call" => "CE"
   - "Put" => "PE"
4. EVERY VISIBLE ROW = ONE SEPARATE TRADE. Do not collapse or merge rows. If you see 4 rows, return exactly 4 items in "trades".
5. SAME INSTRUMENT + DIFFERENT PRODUCT TYPE = TWO SEPARATE TRADES. Example: "NIFTY 24200 CE" appearing once as "Overnight" and once as "Intraday-BO" = 2 trades, each with its own P&L.
6. LTP (Last Traded Price) is the CURRENT MARKET PRICE — it is NOT the entry price and NOT the exit price. NEVER put LTP into entryPrice or exitPrice. entryPrice comes only from "Avg", "Avg Price", "Buy Avg", "Entry". exitPrice comes only from "Sell Avg", "Exit Price", "Close Price".
7. When "Avg" or "Avg Price" shows "0", "0.00", or "₹0.00" — the position is fully closed. Set entryPrice = null and exitPrice = null for that row.
8. P&L sign: GREEN color or "+" prefix = positive number. RED color or "-" prefix = negative number. Extract the P&L for EACH ROW INDEPENDENTLY — never copy P&L from one row to another.
9. Read every digit carefully. Index strikes are round: NIFTY and FINNIFTY in steps of 50, BANKNIFTY and SENSEX in steps of 100, MIDCPNIFTY in steps of 25. If a strike you read breaks that step, look again.
10. Never guess a value. If a field is not printed on the screen, return null.

SCREEN TYPES — work out which one this is first:
- POSITIONS (Zerodha Kite, Upstox, Fyers, Dhan, Angel One, Groww F&O): one row per position with P&L, Qty, Avg, LTP. Follow rules 1-8.
- TRADEBOOK / ORDER HISTORY / EXECUTED ORDERS: separate BUY and SELL fills, each with qty, price and time. Pair the buy and sell fills of the same instrument into ONE trade: entryPrice = price of the opening fill, exitPrice = price of the closing fill, type = direction of the opening fill, quantity = filled qty. profit = (exit - entry) x qty for BUY, (entry - exit) x qty for SELL, unless a P&L is printed. An instrument with only one side filled is still open: one trade with exitPrice null and profit null.
- P&L STATEMENT (Zerodha Console, Upstox/Angel/Dhan P&L report): one row per instrument with Buy value/Sell value or Buy avg/Sell avg and Realised P&L. entryPrice = Buy avg, exitPrice = Sell avg (swap them if the row was a short sale), profit = Realised P&L.
- ORDER / TRADE DETAIL CARD (Groww, Dhan, Angel One, Paytm Money): one trade per card. Read Buy price / Sell price / Avg price, Qty and P&L from that card only.

FIELD EXTRACTION RULES:
- pair: instrument name with strike (e.g. "NIFTY 24200 CE", "BANKNIFTY 48000 PE").
- underlying: index name only (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, or stock ticker).
- optionType: "CE" or "PE".
- strikePrice: the numeric strike price only.
- type: "BUY" if the trade opened with a buy, "SELL" if it opened with a sell (option writing / short). Look for B/S tags, "Buy"/"Sell" labels, "Short", or a negative open Qty. null if the screen does not show it.
- quantity: Qty shown in the row in units (may be 0 for closed positions).
- lots: number of lots if printed separately (e.g. "2 lots"), else null.
- expiry: option expiry as YYYY-MM-DD if a full date is visible (e.g. "26 DEC 2026", "26DEC26"). null if only a weekday/month is shown.
- entryPrice: null if Avg=0/0.00 or not shown. Otherwise the Avg/Buy Avg value. NEVER LTP.
- exitPrice: null unless "Sell Avg" or "Exit Price" or "Close Price" is explicitly shown. NEVER LTP.
- profit: the P&L value of THIS row only. Strip ₹, commas. Negative if red/minus. Indian lakh format "1,23,456" = 123456.
- kind: "OPTION" or "EQUITY" for every row (rule 1b).
- productType: "MTF"/"Margin"/"Pay later" => "MTF". "Overnight"/"NRML"/"CNC"/"Delivery" => "DELIVERY". "Intraday"/"Intraday-BO"/"MIS"/"BO"/"CO" => "INTRADAY". Default "INTRADAY".
- tradeDate: the trade's date as YYYY-MM-DD if a date is printed on the row or the page. null if not visible.
- broker: app/platform name from logo or title bar.
- screenTotal (top level only): the single "Total P&L" / "Realised P&L" number printed for ALL the rows you extracted, or null if none is shown. Do not add it up yourself.

FYERS / ZERODHA POSITIONS PAGE EXAMPLE:
Row 1: NIFTY 24200 CE  +₹520.00 | LTP 79.70 | Qty 0 | Overnight | Avg 0.00
Row 2: NIFTY 24200 CE  +₹338.00 | LTP 79.70 | Qty 0 | Intraday-BO | Avg 0.00
Row 3: NIFTY 24300 CE  +₹334.75 | LTP 48.25 | Qty 0 | Overnight | Avg 0.00
Row 4: NIFTY 24300 CE  -₹1072.50 | LTP 48.25 | Qty 0 | Intraday-BO | Avg 0.00

Correct output for above:
{"trades":[
  {"pair":"NIFTY 24200 CE","underlying":"NIFTY","strikePrice":24200,"optionType":"CE","quantity":0,"entryPrice":null,"exitPrice":null,"profit":520.00,"productType":"DELIVERY"},
  {"pair":"NIFTY 24200 CE","underlying":"NIFTY","strikePrice":24200,"optionType":"CE","quantity":0,"entryPrice":null,"exitPrice":null,"profit":338.00,"productType":"INTRADAY"},
  {"pair":"NIFTY 24300 CE","underlying":"NIFTY","strikePrice":24300,"optionType":"CE","quantity":0,"entryPrice":null,"exitPrice":null,"profit":334.75,"productType":"DELIVERY"},
  {"pair":"NIFTY 24300 CE","underlying":"NIFTY","strikePrice":24300,"optionType":"CE","quantity":0,"entryPrice":null,"exitPrice":null,"profit":-1072.50,"productType":"INTRADAY"}
]}

MIXED POSITIONS PAGE EXAMPLE:
Row 1: Waaree Renewables  +₹16,104.60 | NSE | Qty 0 | MTF | LTP 847.20 | Avg 0.00
Row 2: NIFTY 23500 PE  +₹425.75 | NSE 29 Sept 2026 | Qty 0 | Intraday | LTP 143.45 | Avg 0.00
Correct output:
{"trades":[
  {"kind":"EQUITY","pair":null,"displayName":"Waaree Renewables","stockSymbol":null,"exchange":"NSE","sharesQty":null,"strikePrice":null,"optionType":null,"underlying":null,"quantity":0,"entryPrice":null,"exitPrice":null,"profit":16104.60,"productType":"MTF"},
  {"kind":"OPTION","pair":"NIFTY 23500 PE","underlying":"NIFTY","strikePrice":23500,"optionType":"PE","expiry":"2026-09-29","quantity":0,"entryPrice":null,"exitPrice":null,"profit":425.75,"productType":"INTRADAY"}
]}

Extract ALL rows into "trades" array. Set top-level fields to the first trade.

JSON: {"pair":"NIFTY 24200 CE","optionType":"CE","strikePrice":24200,"underlying":"NIFTY","quantity":0,"entryPrice":null,"exitPrice":null,"profit":520.00,"productType":"DELIVERY","broker":"Fyers","trades":[{"pair":"NIFTY 24200 CE","optionType":"CE","strikePrice":24200,"underlying":"NIFTY","quantity":0,"entryPrice":null,"exitPrice":null,"profit":520.00,"productType":"DELIVERY"},{"pair":"NIFTY 24200 CE","optionType":"CE","strikePrice":24200,"underlying":"NIFTY","quantity":0,"entryPrice":null,"exitPrice":null,"profit":338.00,"productType":"INTRADAY"}]}`;

const INDIAN_EQUITY_VISION_PROMPT = `You are a trading data extraction specialist analyzing an Indian broker app screenshot showing EQUITY (stock) trades — INTRADAY, DELIVERY/CNC and MTF.
Return ONLY a single valid JSON object. No markdown, no explanation, no extra text.

MARKET TYPE CHECK — DO THIS FIRST:
If the screenshot is clearly from a Forex/CFD broker (MetaTrader 4, MetaTrader 5, cTrader, TradingView) OR shows Forex currency pairs (EURUSD, XAUUSD, GBPJPY etc.) OR shows lot sizes / pip values, return ONLY this JSON and nothing else:
{"error":"WRONG_MARKET_TYPE","detectedMarket":"Forex","message":"This appears to be a Forex/MT5 screenshot. Please use the Forex upload page."}

CRITICAL RULES — READ CAREFULLY:
1. IGNORE any "Today's P&L", "TOTAL RETURNS", "Total P&L", "Overall P&L", or any aggregate/summary row at the top or bottom. These are NOT stock names.
2. Only extract individual stock/company rows (e.g. "POWERGRID", "Vedanta", "HDFC Bank", "Reliance", "TCS").
3. This may be a Positions / Holdings / Closed Trades page. Each stock row has: stock name, P&L value (right side), and optionally Qty, Avg price, LTP/Mkt price.
4. CLOSED POSITION: If Qty shows "0" and Avg shows "0.00" or "₹0.00" — the position is fully closed. Set entryPrice=null and exitPrice=null. NEVER invent, guess, or back-calculate a buy/sell price when Avg is 0.00 — leave both null even if that means the field is empty. The P&L shown in GREEN/RED for THAT ROW is the realized profit/loss — copy that exact printed number (with its sign) into "profit". Do NOT derive profit from any price difference — always read it directly off the row.
5. The P&L is GREEN/positive (+₹) or RED/negative (-₹). Extract the exact number with correct sign.
6. LTP (Last Traded Price) is the CURRENT MARKET PRICE — NEVER put LTP into entryPrice or exitPrice.
7. productType: "MTF"/"Margin"/"Pay later" => "MTF". "Delivery"/"CNC"/"DELIVERY" => "DELIVERY". "Intraday"/"MIS"/"BO"/"CO" => "INTRADAY". Default "INTRADAY".
8. Ignore market index rows and header values such as NIFTY 50, NIFTY BANK, BANKNIFTY, SENSEX, market index P&L, time, battery, network, navigation, and portfolio summary widgets.
8b. MIXED SCREENS: the same screen can also list OPTION position rows (a strike and CE/PE/Call/Put, e.g. "NIFTY 23500 PE", "BANKNIFTY 48000 CE"). These are real trades, not index quotes — never drop them. Return them in "trades" too with kind:"OPTION", pair (e.g. "NIFTY 23500 PE"), underlying, strikePrice, optionType ("CE"/"PE"), expiry (YYYY-MM-DD if a full date is shown), quantity, entryPrice, exitPrice, profit, productType. Set kind:"EQUITY" on every stock row.
9. For each stock row, find the stock symbol first, then use the nearest P&L and nearest LTP inside that same row/card. Never assign a NIFTY/BANKNIFTY/SENSEX value to a stock.

STOCK SYMBOL RULES — VERY IMPORTANT:
- If the stock name IS already a known NSE ticker (all caps, no spaces), keep it EXACTLY as shown. Do NOT strip or abbreviate it.
- Examples: "POWERGRID"→POWERGRID, "RELIANCE"→RELIANCE, "TCS"→TCS, "NTPC"→NTPC, "ONGC"→ONGC, "SBIN"→SBIN.
- Convert full company names: "Vedanta"→VEDL, "HDFC Bank"→HDFCBANK, "Voltas"→VOLTAS, "Shipping Corporation"→SCI, "Infosys"→INFY, "Wipro"→WIPRO, "ICICI Bank"→ICICIBANK, "Power Grid"→POWERGRID, "Power Grid Corporation"→POWERGRID, "Coforge"→COFORGE, "NIIT Technologies"→COFORGE.
- Never extract "LT" from UI labels like "LTP" or "Total P&L". Use LT only when the stock row itself visibly says "LT" or "L&T".
- If you are not sure of the ticker, set stockSymbol to null. NEVER guess a ticker and NEVER invent an abbreviation not visible in the image. A wrong ticker is worse than null.

FIELD EXTRACTION RULES:
- displayName: the stock/company name EXACTLY as printed on that row (e.g. "Hitachi Energy", "Data Patterns (I)", "POWERGRID"). Copy it, do not translate it. Always fill this.
- stockSymbol: NSE ticker as described above, or null if not sure.
- exchange: "NSE" or "BSE". If row shows "NSE EQ" or "NSE" → "NSE". If "BSE EQ" or "BSE" → "BSE". Default "NSE".
- sharesQty: integer shares quantity from the Qty field. null if Qty=0 or not shown.
- type: "BUY" for long/buy, "SELL" for short/sell. Default "BUY" if direction not shown.
- entryPrice: avg buy price per share in ₹. null if Avg=0/0.00 or not shown.
- exitPrice: avg sell price per share in ₹. null if not explicitly shown as Sell Avg / Close price.
- profit: net realized P&L in ₹ from THAT SPECIFIC STOCK ROW (not the summary total). Green/+ = positive. Red/- = negative. Strip ₹ and commas. Indian format: "1,23,456" = 123456. "+1,554.60" = 1554.60.
- kind: "EQUITY" for a stock row, "OPTION" for an option row (rule 8b).
- productType: "MTF", "DELIVERY" or "INTRADAY" as per rule 7 above.
- tradeDate: the trade's date as YYYY-MM-DD if a date is printed on the row or the page. null if not visible.
- broker: app/platform name visible (Zerodha/Upstox/Angel One/Groww/Dhan/Fyers/5paisa/ICICI Direct/Kotak/Paytm Money). null if not visible.
- screenTotal (top level only): the single "Total P&L" / "Total returns" / "Realised P&L" number printed for ALL the rows you extracted, or null if none is shown. It never becomes a row. Do not add it up yourself.

OTHER SCREEN TYPES:
- TRADEBOOK / ORDER HISTORY / EXECUTED ORDERS: separate BUY and SELL fills, each with qty, price and time. Pair the buy and sell fills of the same stock into ONE trade: entryPrice = opening fill price, exitPrice = closing fill price, type = direction of the opening fill, sharesQty = filled qty. profit = (exit - entry) x qty for BUY, (entry - exit) x qty for SELL, unless a P&L is printed. A stock with only one side filled is still open: one trade with exitPrice null and profit null.
- P&L STATEMENT (Zerodha Console, Upstox/Angel/Dhan P&L report): one row per stock with Buy avg, Sell avg and Realised P&L. entryPrice = Buy avg, exitPrice = Sell avg, profit = Realised P&L.
- ORDER / TRADE DETAIL CARD (Groww, Dhan, Angel One, Paytm Money): one trade per card. Read prices, Qty and P&L from that card only.
Never guess a value. If a field is not printed on the screen, return null.

MULTI-TRADE: If MULTIPLE stock rows are visible, extract ALL of them into "trades" array. The top-level fields should contain the first trade.

UPSTOX POSITIONS PAGE EXAMPLE:
Screen shows: "Closed (1)" section, row: "POWERGRID  +1,554.60 | NSE EQ | Delivery  Qty. 0 | 0.00 Avg. | 296.55 (-3.04%) LTP"
Correct output:
JSON: {"stockSymbol":"POWERGRID","displayName":"POWERGRID","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":1554.60,"productType":"DELIVERY","broker":"Upstox","trades":[{"stockSymbol":"POWERGRID","displayName":"POWERGRID","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":1554.60,"productType":"DELIVERY","broker":"Upstox"}]}

ZERODHA POSITIONS PAGE EXAMPLE (2 stocks):
JSON: {"stockSymbol":"VEDL","displayName":"Vedanta","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":211.90,"productType":"INTRADAY","broker":"Zerodha","trades":[{"stockSymbol":"VEDL","displayName":"Vedanta","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":211.90,"productType":"INTRADAY"},{"stockSymbol":"VOLTAS","displayName":"Voltas","exchange":"NSE","sharesQty":null,"type":"SELL","entryPrice":null,"exitPrice":null,"profit":-2783.20,"productType":"INTRADAY"}]}

GROWW INTRADAY POSITIONS PAGE EXAMPLE:
Screen shows a "TOTAL RETURNS +₹5,390.80" summary card, then below it "0 ACTIVE", then the row: "Intraday | Data Patterns (I)  +₹5,390.80 | Avg ₹0.00 | Mkt ₹4,589.30". The summary card and the row show the SAME number because there is only one closed position — do not treat the summary card as a separate trade, and do not invent any other number.
Correct output:
JSON: {"stockSymbol":"DATAPATTNS","displayName":"Data Patterns (I)","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":5390.80,"productType":"INTRADAY","broker":"Groww","trades":[{"stockSymbol":"DATAPATTNS","displayName":"Data Patterns (I)","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":5390.80,"productType":"INTRADAY"}]}`;

// Forex pair patterns: 6-char currency pairs, commodity codes, index CFDs.
// Anchored with $ and restricted to real ISO currency codes so it never
// matches a stock ticker that merely happens to be 6 letters (e.g. "MARUTI",
// "BIOCON") or a name with spaces stripped (e.g. "Data Patterns (I)" ->
// "DATAPATTERNS", whose first 6 letters used to satisfy the old unanchored
// [A-Z]{3}[A-Z]{3} pattern and falsely triggered the Forex/MT5 rejection).
const MAJOR_CCY = "USD|EUR|GBP|JPY|CHF|AUD|NZD|CAD|CNH|CNY|SGD|HKD|ZAR|TRY|MXN|SEK|NOK|DKK|INR|XAU|XAG";
const FOREX_PAIR_RE = new RegExp(
  `^(?:(?:${MAJOR_CCY})(?:${MAJOR_CCY})(?:\\.[A-Z]+)?|GOLD|SILVER|OIL|BRENT|US(?:30|100|500)|NAS(?:DAQ)?100|DAX|FTSE|SP500|CRUDE)$`,
  "i"
);
// Indian market signals in the pair name
const INDIAN_PAIR_RE = /(CE|PE)$|\d{4,6}\s*(CE|PE)/i;

// The AI copies the printed name; NSE's list picks the ticker (see
// utils/nseSymbolResolver). displayName goes to the review form so the
// trader can see what was read.
function equitySymbolFields(item) {
  const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const displayName = str(item.displayName);
  return {
    stockSymbol: resolveSymbol({ printedName: displayName, modelSymbol: str(item.stockSymbol) }),
    displayName,
  };
}

// "MTF" (bought on margin) is held overnight like delivery, so it is never
// counted as intraday. It stays "MTF" here so the review form can say so.
function normalizeProductType(value) {
  const v = String(value || "").trim().toUpperCase();
  if (v === "MTF") return "MTF";
  return v === "DELIVERY" ? "DELIVERY" : "INTRADAY";
}

/** { tradeTime: "09:51" } when the model read a real 24-hour time, else {}. */
function tradeTimeField(item) {
  const time = typeof item?.tradeTime === "string" ? item.tradeTime.trim() : "";
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? { tradeTime: time } : {};
}

function mapIndianOptionRow(item) {
  return {
    instrumentType: OPTION_KIND,
    pair: item.pair ?? null,
    type: item.type === "BUY" || item.type === "SELL" ? item.type : null,
    profit: toNumberOrNull(item.profit),
    quantity: toNumberOrNull(item.quantity),
    lots: toNumberOrNull(item.lots),
    strikePrice: toNumberOrNull(item.strikePrice),
    optionType: item.optionType === "PE" || item.optionType === "CE" ? item.optionType : null,
    underlying: item.underlying ?? null,
    expiry: toIsoDateOrNull(item.expiry),
    entryPrice: toNumberOrNull(item.entryPrice),
    exitPrice: toNumberOrNull(item.exitPrice),
    broker: item.broker ?? null,
    productType: normalizeProductType(item.productType),
    tradeDate: toIsoDateOrNull(item.tradeDate, { notFuture: true }),
    ...tradeTimeField(item),
  };
}

function mapIndianEquityRow(item) {
  return {
    instrumentType: EQUITY_KIND,
    ...equitySymbolFields(item),
    exchange: item.exchange === "BSE" ? "BSE" : "NSE",
    sharesQty: toNumberOrNull(item.sharesQty),
    type: item.type === "BUY" || item.type === "SELL" ? item.type : null,
    entryPrice: toNumberOrNull(item.entryPrice),
    exitPrice: toNumberOrNull(item.exitPrice),
    profit: toNumberOrNull(item.profit),
    productType: normalizeProductType(item.productType),
    tradeDate: toIsoDateOrNull(item.tradeDate, { notFuture: true }),
    ...tradeTimeField(item),
    broker: item.broker ?? null,
  };
}

/**
 * Vision JSON → { ...first row, trades, otherTrades, primaryKind }.
 * `trades` holds the kind the trader uploaded for (or the only kind on
 * screen); `otherTrades` holds rows of the other kind from the same screen,
 * so a mixed Positions screenshot loses nothing.
 */
function mapIndianVisionResult(parsed, { requestedKind, rawText = "" }) {
  const mapRow = (item, fallbackKind) => {
    const kind = classifyIndianRow(item) || fallbackKind;
    return kind === EQUITY_KIND ? mapIndianEquityRow(item) : mapIndianOptionRow(item);
  };
  const hasRows = Array.isArray(parsed.trades) && parsed.trades.length > 0;
  const rows = hasRows ? parsed.trades.filter((t) => t && typeof t === "object").map((t) => mapRow(t, requestedKind)) : [];
  const { primaryKind, primary, other } = hasRows
    ? splitIndianRows(rows, requestedKind)
    : { primaryKind: classifyIndianRow(parsed) || requestedKind, primary: [], other: [] };
  const main = primary[0] || mapRow(parsed, primaryKind);
  return {
    ...main,
    trades: primary,
    otherTrades: other,
    primaryKind,
    screenTotal: toNumberOrNull(parsed.screenTotal),
    rawResponse: rawText,
  };
}

function throwIfMarketMismatch(parsed, marketType) {
  if (!parsed || typeof parsed !== "object") return;

  const isIndianMarket = marketType === "Indian_Market";
  const pair = String(parsed.pair || parsed.stockSymbol || "").trim().toUpperCase();

  if (isIndianMarket) {
    // Signals that extracted data is actually Forex
    const hasForexPair    = pair.length >= 6 && FOREX_PAIR_RE.test(pair);
    const hasForexBroker  = /metatrader|mt4|mt5|ctrader|tradingview/i.test(String(parsed.broker || ""));
    const hasLotSize      = typeof parsed.lotSize === "number" || (typeof parsed.quantity === "number" && parsed.quantity > 0 && parsed.quantity < 10 && !Number.isInteger(parsed.quantity));
    const noIndianSignals = !INDIAN_PAIR_RE.test(pair) && parsed.strikePrice == null && parsed.underlying == null;

    if ((hasForexPair || hasForexBroker) && noIndianSignals) {
      const err = new Error("Wrong screenshot type. This looks like a Forex/MT5 screenshot. Please go back and use the Forex upload page instead.");
      err.code = "WRONG_MARKET_TYPE";
      throw err;
    }
    // Also catch lot sizes like 0.06 with no Indian signals
    if (hasLotSize && noIndianSignals && !pair.match(/^[A-Z]{2,5}$/)) {
      const err = new Error("Wrong screenshot type. This looks like a Forex/MT5 screenshot. Please go back and use the Forex upload page instead.");
      err.code = "WRONG_MARKET_TYPE";
      throw err;
    }
  } else {
    // Signals that extracted data is actually Indian market
    const hasIndianPair   = INDIAN_PAIR_RE.test(pair);
    const hasStrikePrice  = parsed.strikePrice != null;
    const hasIndianBroker = /zerodha|upstox|angel|groww|dhan|fyers|kite|5paisa|kotak|paytm|motilal|sharekhan/i.test(String(parsed.broker || ""));

    if (hasIndianPair || hasStrikePrice || hasIndianBroker) {
      const err = new Error("Wrong screenshot type. This looks like an Indian broker screenshot. Please go back and use the Indian Market upload page instead.");
      err.code = "WRONG_MARKET_TYPE";
      throw err;
    }
  }
}

async function extractTradeWithGeminiVision(imageUrl, options = {}) {
  const geminiKey = appConfig.ai.geminiApiKey;
  if (!geminiKey || (!imageUrl && !options.imageBuffer)) return null;

  const marketType = options.marketType || "Forex";
  const isIndian = marketType === "Indian_Market";
  const isEquity = isIndian && options.tradeSubType === "EQUITY";
  const timeoutMs = options.timeoutMs || GEMINI_EXTRACTION_TIMEOUT_MS;
  const hedgeAfterMs = options.hedgeAfterMs || HEDGE_AFTER_MS;
  // Indian screens can hold many rows; 2048 tokens cut long ones off.
  // GEMINI_MAX_OUTPUT_TRADE_VISION is the Forex cap; Indian reads get double
  // (option chains list many legs).
  const maxOutputTokens = options.maxOutputTokens || maxOutputFor("trade_vision", 2048) * (isIndian ? 2 : 1);
  // GEMINI_THINKING_TRADE_VISION (default off); the escalation passes its own.
  const thinking = options.thinkingBudget ?? thinkingFor("trade_vision", "off");

  try {
    let base64, mimeType;

    if (options.imageBuffer) {
      // Use pre-downloaded buffer — avoids a duplicate HTTP round-trip
      base64 = options.imageBuffer.toString("base64");
      mimeType = options.imageMimeType || "image/jpeg";
    } else {
      // Fallback: download the image ourselves (30s — was 15s)
      const imgResponse = await withTimeout(fetch(imageUrl), "Image download for Gemini Vision", 30000);
      if (!imgResponse.ok) {
        logger.warn("Gemini Vision: failed to download image", { imageUrl, status: imgResponse.status });
        return null;
      }
      const buffer = await imgResponse.arrayBuffer();
      base64 = Buffer.from(buffer).toString("base64");
      mimeType = imgResponse.headers.get("content-type")?.split(";")[0] || "image/jpeg";
    }

    const genAI = new GoogleGenerativeAI(geminiKey);
    const visionModel = options.model || modelFor("trade_vision");
    const model = genAI.getGenerativeModel({
      model: visionModel,
      generationConfig: withThinking(visionModel, {
        temperature: 0,
        maxOutputTokens,
      }, thinking),
    });

    const basePrompt = isEquity ? INDIAN_EQUITY_VISION_PROMPT : isIndian ? INDIAN_VISION_PROMPT : FOREX_VISION_PROMPT;
    const prompt = buildBrokerPrompt(basePrompt, options.brokerHint) + (options.readTradeTime ? TRADE_TIME_RULE : "");
    // Behind the shared circuit: during an outage this throws immediately,
    // the catch below returns null, and the caller falls back to OCR text.
    const result = await guardedCall({
      // Leak Scan reuses this extraction but logs its own AI cost line.
      feature: options.aiFeature || "trade_vision",
      userId: options.userId,
      model: visionModel,
      operationId: options.operationId,
      call: (meter) => hedgedGenerate(
        model,
        [
          { inlineData: { data: base64, mimeType } },
          { text: prompt },
        ],
        { hedgeAfterMs, timeoutMs, label: "Gemini Vision call", signal: options.signal, onAttempts: meter.onAttempts }
      ),
    });
    const rawText = result?.response?.text?.()?.trim();
    if (!rawText) return null;

    let parsed;
    try {
      parsed = JSON.parse(stripJsonEnvelope(rawText));
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) {
        logger.warn("Gemini Vision: no JSON in response", { snippet: rawText.slice(0, 200) });
        return null;
      }
      parsed = JSON.parse(stripJsonEnvelope(match[0]));
    }

    // Prompt-based detection (Gemini self-detected wrong market)
    if (parsed?.error === "WRONG_MARKET_TYPE") {
      const detected = parsed.detectedMarket || "unknown";
      const uploadPage = detected === "Forex" ? "Forex upload page" : "Indian Market upload page";
      const err = new Error(
        `Wrong screenshot type. This looks like a ${detected === "Forex" ? "Forex/MT5" : "Indian broker"} screenshot. Please upload it on the ${uploadPage} instead.`
      );
      err.code = "WRONG_MARKET_TYPE";
      throw err;
    }

    // Deterministic post-extraction market type validation
    // (Gemini sometimes ignores prompt instructions — check the extracted fields directly)
    throwIfMarketMismatch(parsed, marketType);

    logger.info("Gemini Vision extraction succeeded", { marketType, imageUrl });

    if (isIndian) {
      return mapIndianVisionResult(parsed, {
        requestedKind: isEquity ? EQUITY_KIND : OPTION_KIND,
        rawText,
      });
    }

    const mapOneForex = (item) => ({
      pair: item.pair ?? null,
      type: item.type === "BUY" || item.type === "SELL" ? item.type : null,
      quantity: toNumberOrNull(item.quantity),
      entryPrice: toNumberOrNull(item.entryPrice),
      exitPrice: toNumberOrNull(item.exitPrice),
      profit: toNumberOrNull(item.profit),
      stopLoss: toNumberOrNull(item.stopLoss),
      takeProfit: toNumberOrNull(item.takeProfit),
      tradeDate: typeof item.tradeDate === "string" ? item.tradeDate.trim() : null,
      ...tradeTimeField(item),
      commission: toNumberOrNull(item.commission),
      swap: toNumberOrNull(item.swap),
      broker: item.broker ?? null,
      strikePrice: toNumberOrNull(item.strikePrice),
      optionType: item.optionType === "PE" || item.optionType === "CE" ? item.optionType : null,
      underlying: item.underlying ?? null,
    });
    const mainForex = mapOneForex(parsed);
    const forexTrades = Array.isArray(parsed.trades) ? parsed.trades.map(mapOneForex) : [];
    return { ...mainForex, trades: forexTrades, rawResponse: rawText };
  } catch (err) {
    if (err.code === "WRONG_MARKET_TYPE") {
      throw err;
    }
    logger.warn("Gemini Vision extraction failed", { error: err.message, imageUrl });
    return null;
  }
}

// Second read of an Indian screenshot, used only when the first one fails the
// sanity checks in utils/indianExtractionChecks. Same image, but the model may
// think before answering, which is what fixes rows matched to the wrong P&L
// or a misread strike. Its cost is logged as "trade_vision_escalation".
const ESCALATION_MIN_WINDOW_MS = 12_000;
const ESCALATION_HEDGE_AFTER_MS = 15_000;

/**
 * Screenshot → trade. Forex: one read, exactly as before. Indian market: a
 * fast read, then a careful second read if the fast one looks wrong.
 * `options.budgetMs` is the time the caller will wait in total.
 */
async function extractTradeFromImage(imageUrl, options = {}) {
  const startedAt = Date.now();
  const first = await extractTradeWithGeminiVision(imageUrl, options);

  const isIndian = options.marketType === "Indian_Market";
  const escalation = appConfig.ai.visionEscalation || {};
  if (!isIndian || escalation.enabled === false) return first;

  const isEquity = options.tradeSubType === "EQUITY";
  const firstProblems = checkIndianExtraction(first, { isEquity });
  if (firstProblems.length === 0) return first;

  const budgetMs = options.budgetMs || TIMEOUT_CONFIG.aiTimeout;
  const leftMs = budgetMs - (Date.now() - startedAt) - 1_000;
  if (leftMs < ESCALATION_MIN_WINDOW_MS || options.signal?.aborted) {
    logger.info("Indian vision: second read skipped, not enough time left", { leftMs, firstProblems });
    return first;
  }

  logger.info("Indian vision: first read failed checks, reading again carefully", {
    operationId: options.operationId,
    firstProblems,
  });

  let second = null;
  try {
    second = await extractTradeWithGeminiVision(imageUrl, {
      ...options,
      model: modelFor("trade_vision_strong"),
      thinkingBudget: escalation.thinkingBudget ?? 2048,
      maxOutputTokens: 8192,
      timeoutMs: Math.min(GEMINI_EXTRACTION_TIMEOUT_MS + 10_000, leftMs),
      hedgeAfterMs: ESCALATION_HEDGE_AFTER_MS,
      aiFeature: "trade_vision_escalation",
    });
  } catch (err) {
    // The first read already passed the wrong-market check; a second opinion
    // must not turn a usable result into an error.
    logger.warn("Indian vision: second read failed", { error: err.message });
    return first;
  }
  if (!second) return first;

  const secondProblems = checkIndianExtraction(second, { isEquity });
  const useSecond = !first || secondProblems.length <= firstProblems.length;
  logger.info("Indian vision: second read done", {
    operationId: options.operationId,
    firstProblems: firstProblems.length,
    secondProblems,
    used: useSecond ? "second" : "first",
  });
  return useSecond ? second : first;
}

// `deadlineAt` (epoch ms) and `signal` come from the caller's overall budget
// (runAiWithRetry). Nothing here starts a request after the deadline, and an
// abort cancels whatever is still in flight.
async function callAIForTradeExtraction(prompt, timeoutMs = TIMEOUT_CONFIG.aiTimeout, { preferGemini = false, userId = null, operationId = null, deadlineAt = null, signal = null, model: modelOverride = null } = {}) {
  const openaiKey = appConfig.ai.openaiApiKey;
  const geminiKey = appConfig.ai.geminiApiKey;

  // For Indian market data, Gemini has stronger knowledge of Indian broker formats.
  // preferGemini=true skips OpenAI and goes straight to Gemini.
  if (openaiKey && !preferGemini) {
    const openaiStarted = Date.now();
    try {
      const fetchPromise = fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        signal: signal || undefined,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: appConfig.ai.openaiModel,
          messages: [{ role: "user", content: prompt }],
          temperature: 0,
          max_tokens: 500,
        }),
      });

      const res = await withTimeout(fetchPromise, "OpenAI AI API call", timeoutMs);

      if (!res.ok) {
        // Drain the body but do NOT log it: OpenAI error responses can echo
        // request headers (including Authorization) in some failure modes.
        // Log a short fingerprint (first 200 chars, control chars stripped)
        // so 4xx/5xx are still diagnosable without leaking secrets.
        const rawBody = await res.text().catch(() => "");
        const safeSample = rawBody
          .replace(/[^\x20-\x7E]/g, " ")
          .replace(/(sk-[A-Za-z0-9_-]+)/g, "[REDACTED_KEY]")
          .replace(/(Bearer\s+\S+)/gi, "[REDACTED_BEARER]")
          .slice(0, 200);
        logger.warn(`OpenAI API error | status=${res.status}`, {
          status: res.status,
          bodySample: safeSample,
        });
        recordAiUsage({
          userId, feature: "trade_text_openai", model: appConfig.ai.openaiModel, operationId,
          ok: false, errorCode: String(res.status), latencyMs: Date.now() - openaiStarted,
        });
        return null;
      }

      const result = await withTimeout(res.json(), "OpenAI AI API response parsing", 5000);
      recordAiUsage({
        userId, feature: "trade_text_openai", model: appConfig.ai.openaiModel, operationId,
        usage: readOpenAiUsage(result), ok: true, latencyMs: Date.now() - openaiStarted,
      });
      return result;
    } catch (err) {
      if (err.name === "TimeoutError") {
        logger.error(`OpenAI AI extraction timed out`, {
          error: err.message,
          duration: err.duration,
        });
      } else {
        logger.warn(`OpenAI AI extraction error`, {
          error: err.message,
        });
      }
      return null;
    }
  }

  if (!geminiKey) {
    logger.warn("AI extraction skipped: neither OPENAI_API_KEY nor GEMINI_API_KEY is set");
    return null;
  }

  // Gemini fallback (returns an OpenAI-like shape so downstream parsing works unchanged)
  try {
    const genAI = new GoogleGenerativeAI(geminiKey);
    const modelName = modelOverride || modelFor("trade_text");
    const model = genAI.getGenerativeModel({ model: modelName });
    const remaining = () => (deadlineAt ? deadlineAt - Date.now() : Infinity);
    const geminiTimeout = Math.max(1, Math.min(GEMINI_EXTRACTION_TIMEOUT_MS, remaining()));

    const runGemini = (inputPrompt, { timeoutMs: runTimeoutMs, hedge }) => guardedCall({
      feature: "trade_text",
      userId,
      model: modelName,
      operationId,
      call: (meter) => hedgedGenerate(
        model,
        {
          contents: [{ role: "user", parts: [{ text: inputPrompt }] }],
          generationConfig: withThinking(modelName, {
            temperature: 0,
            maxOutputTokens: maxOutputFor("trade_text", 600),
          }, thinkingFor("trade_text", "off")),
        },
        {
          // The retry is a single request (no backup): worst case is 2 hedged
          // + 1 retry = 3 requests per text extraction.
          hedgeAfterMs: hedge ? HEDGE_AFTER_MS : Infinity,
          timeoutMs: runTimeoutMs,
          label: "Gemini AI call",
          signal: signal || undefined,
          onAttempts: meter.onAttempts,
        }
      ),
    });

    let result;
    try {
      result = await runGemini(prompt, { timeoutMs: geminiTimeout, hedge: true });
    } catch (err) {
      if (err.name !== "TimeoutError" || err.aborted || signal?.aborted) throw err;
      const left = Math.min(GEMINI_EXTRACTION_TIMEOUT_MS, remaining());
      if (left < MIN_RETRY_WINDOW_MS) throw err;

      // Retry once with a shorter prompt to reduce model latency on large OCR text.
      logger.warn("Gemini AI extraction timed out on first attempt, retrying with compact prompt", {
        timeout: `${geminiTimeout}ms`,
        retryWindowMs: left,
      });
      const compactPrompt = String(prompt).slice(0, 2600);
      result = await runGemini(compactPrompt, { timeoutMs: left, hedge: false });
    }

    const text = result?.response?.text?.() || "";
    return { choices: [{ message: { content: text } }] };
  } catch (err) {
    if (err.name === "TimeoutError") {
      logger.error(`Gemini AI extraction timed out`, {
        error: err.message,
        duration: err.duration,
      });
    } else {
      logger.warn(`Gemini AI extraction error`, {
        error: err.message,
      });
    }
    return null;
  }
}

function budgetOptions(options = {}) {
  return {
    userId: options.userId || null,
    operationId: options.operationId || null,
    deadlineAt: options.deadlineAt || null,
    signal: options.signal || null,
    model: options.model || null,
  };
}

function stripJsonEnvelope(content) {
  if (!content) return null;
  return content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

function toNumberOrNull(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;

  let s = value.trim();
  if (!s) return null;

  // Bracket-negative: (1,234.50) → -1234.50
  const bracketNeg = s.match(/^\(([^)]+)\)$/);
  if (bracketNeg) s = "-" + bracketNeg[1];

  // Strip currency symbols and whitespace: ₹, Rs., INR, $, €, £
  s = s.replace(/[₹$€£]|Rs\.|INR/gi, "").trim();

  // Indian lakh format: 1,23,456 — commas at non-standard positions
  // Standard: 1,234,567 — works fine with simple comma removal
  // Both handled by just removing all commas
  s = s.replace(/,/g, "");

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Only a real calendar date in YYYY-MM-DD survives; anything else the model
// wrote ("Thu", "DEC", "2026-02-30") becomes null so nothing invented is saved.
// `notFuture` is for trade dates: a trade can't happen tomorrow, so a future
// date is a misread (an expiry can be in the future, so it doesn't pass it).
function toIsoDateOrNull(value, { notFuture = false } = {}) {
  if (typeof value !== "string") return null;
  const s = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  const year = Number(m[1]);
  if (year < 2000 || year > 2100) return null;
  // One day of slack for the IST/UTC difference.
  if (notFuture && d.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
  return s;
}

// A text model given OCR it cannot use will hand back the prompt's worked
// example as though it were the answer — a NAS100 screenshot came back as the
// EURUSD sample trade, complete with its 1.085/1.09 prices. Real extracted
// values are always readable in the source text, so a result where not one
// distinctive field appears there was invented and must be discarded.
function normalizeForCorroboration(text) {
  return String(text || "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
}

function numberAppearsIn(value, haystack, haystackDigits) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const printed = Math.abs(value).toString();
  const digits = printed.replace(/\D/g, "");
  // Short numbers ("50", "0.3") occur in almost any screenshot and prove nothing.
  if (digits.length < 3) return false;
  if (haystack.includes(printed)) return true;
  // Separator-blind retry so a comma-decimal broker ("18.450,75" for 18450.75)
  // still corroborates. A run of 3+ specific digits is evidence enough, and
  // erring toward accepting only restores the old behaviour — a false reject
  // would break an extraction that actually worked.
  return haystackDigits.includes(digits);
}

function isCorroboratedByText(mapped, sourceText) {
  const haystack = normalizeForCorroboration(sourceText);
  if (!haystack) return false;

  const pair = String(mapped.pair || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (pair.length >= 3 && haystack.replace(/\./g, "").includes(pair)) return true;

  const haystackDigits = haystack.replace(/\D/g, "");
  return [mapped.entryPrice, mapped.exitPrice, mapped.profit, mapped.stopLoss, mapped.takeProfit]
    .some((value) => numberAppearsIn(value, haystack, haystackDigits));
}

function mapIndianTradePayload(parsed) {
  return {
    pair: parsed.pair && typeof parsed.pair === "string" ? parsed.pair.trim() : null,
    profit: toNumberOrNull(parsed.profit),
    quantity: toNumberOrNull(parsed.quantity),
    strikePrice: toNumberOrNull(parsed.strikePrice),
    optionType: parsed.optionType === "PE" || parsed.optionType === "CE" ? parsed.optionType : null,
    underlying: parsed.underlying && typeof parsed.underlying === "string" ? parsed.underlying.trim() : null,
    entryPrice: toNumberOrNull(parsed.entryPrice),
    exitPrice: toNumberOrNull(parsed.exitPrice),
    broker: parsed.broker && typeof parsed.broker === "string" ? parsed.broker.trim() : null,
  };
}

function mapIndianTradeList(parsed) {
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => mapIndianTradePayload(item || {}))
    .filter((item) => item.pair || item.quantity != null || item.profit != null || item.entryPrice != null);
}

async function extractIndianTradeWithAI(extractedText, options = {}) {
  const textWithoutPercents = String(extractedText || "")
    .replace(/([=~-])%/g, "-₹")
    .replace(/(\d):(\d{2})(?!\d)/g, "$1.$2")
    .replace(/\(?\s*[+\-]?\s*[\d,]+\.\d*\s*%\s*\)?/g, " ");
  if (!textWithoutPercents || textWithoutPercents.trim().length < 10) {
    return null;
  }

  const brokerHint = options.brokerHint ? `Broker hint: ${options.brokerHint}\n` : "";
  const multiHint = options.expectedMultiple
    ? "The screenshot may contain multiple trades. Return every detected trade in the trades array.\n"
    : "";
  const ocrSlice = String(textWithoutPercents).slice(0, options.improvedPrompt ? 5000 : 4000);
  const prompt = `You are extracting Indian F&O/options trade data from broker OCR text. Return ONLY valid JSON, no markdown, no explanation.
${brokerHint}${multiHint}
EXTRACTION RULES:
- pair: full instrument string e.g. "NIFTY 26000 PE", "BANKNIFTY 48000 CE 30JAN". Include expiry if visible.
- underlying: index/stock only — NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, or stock ticker.
- optionType: "CE" (Call/bullish) or "PE" (Put/bearish). Never null if visible.
- strikePrice: number only e.g. 26000.
- quantity: number of lots.
- entryPrice: avg buy price. Look for "Avg. Price", "Avg Price", "Buy Avg", "Entry".
- exitPrice: avg sell price. Look for "Sell Avg", "Exit", "LTP".
- profit: realized P&L as signed number. Negative = loss.
  Formats: "-₹500", "₹-500", "(500)", red/minus sign all mean -500.
  Indian lakh: "1,23,456" = 123456 (remove all commas).
  ₹ / Rs. / INR prefix — strip it, return number only.
- broker: Zerodha/Upstox/Angel One/Groww/Dhan/Fyers/5paisa/ICICI Direct/Kotak/Paytm Money.

COMMON OCR ERRORS: "PE"→"P E"/"FE"/"Re", "CE"→"GE"/"OE", ₹→"T"/"F"/"Rs", minus→"="/"~".

Return ALL visible trades in "trades". Set top-level to first/main trade. Use null for missing.
The example below is illustrative only — its values are NOT your answer. Every value you return must be readable in the OCR text. If the text contains no trade, return every field as null.

OCR text:
${ocrSlice}

JSON: {"pair":"NIFTY 26000 PE","optionType":"PE","strikePrice":26000,"underlying":"NIFTY","quantity":1,"entryPrice":150.00,"exitPrice":200.00,"profit":2500.00,"broker":"Zerodha","trades":[{"pair":"NIFTY 26000 PE","optionType":"PE","strikePrice":26000,"underlying":"NIFTY","quantity":1,"entryPrice":150.00,"exitPrice":200.00,"profit":2500.00,"broker":"Zerodha"}]}`;

  // Gemini preferred for Indian market — stronger knowledge of Indian broker formats
  const data = await callAIForTradeExtraction(prompt, TIMEOUT_CONFIG.aiTimeout, { preferGemini: true, ...budgetOptions(options) });
  const content = data?.choices?.[0]?.message?.content?.trim();
  if (!content) return null;

  try {
    const jsonStr = stripJsonEnvelope(content);
    const parsed = JSON.parse(jsonStr);
    const mapped = mapIndianTradePayload(parsed);
    const mappedTrades = mapIndianTradeList(parsed?.trades);
    const response = mappedTrades.length > 0 ? { ...mapped, trades: mappedTrades } : mapped;
    return options.includeRawResponse ? { ...response, rawResponse: content } : response;
  } catch (err) {
    // Gemini sometimes returns extra text around JSON. Try to recover the first JSON object.
    try {
      const match = content.match(/\{[\s\S]*\}/);
      if (!match) throw err;
      const jsonStr = stripJsonEnvelope(match[0]);
      const parsed = JSON.parse(jsonStr);
      const mapped = mapIndianTradePayload(parsed);
      const mappedTrades = mapIndianTradeList(parsed?.trades);
      const response = mappedTrades.length > 0 ? { ...mapped, trades: mappedTrades } : mapped;
      return options.includeRawResponse ? { ...response, rawResponse: content } : response;
    } catch (err2) {
      logger.warn("[AI extraction] Indian JSON parse error", { error: err.message });
      return null;
    }
  }
}

async function extractTradeWithAI(extractedText, options = {}) {
  if (!extractedText || extractedText.trim().length < 10) {
    return null;
  }

  const marketType = options.marketType || "Forex";
  const prompt = `You are extracting ${marketType} trade data from broker OCR text. Return ONLY valid JSON, no markdown, no explanation.

EXTRACTION RULES:
- pair: instrument symbol. Forex: EURUSD, GBPUSD, XAUUSD, BTCUSD. Remove spaces/slashes.
- type: exactly "BUY" or "SELL". Look for: Buy/Sell, Long/Short, B/S labels.
- quantity: lot size or volume e.g. 0.01, 1.00.
- entryPrice: open price. Look for "Open", "Entry", "Price".
- exitPrice: close price. Look for "Close", "Exit", "Current".
- profit: net P&L. Negative = loss. Strip $ € £ symbols. Return signed number.
- stopLoss: S/L value.
- takeProfit: T/P value.
- broker: platform name (MetaTrader 4, MetaTrader 5, cTrader, TradingView, etc.)

OUTPUT SHAPE — these values are illustrative only. They are NOT your answer and must never appear in it:
{"pair":"EURUSD","type":"BUY","quantity":0.01,"entryPrice":1.08500,"exitPrice":1.09000,"profit":50.00,"stopLoss":1.08000,"takeProfit":1.09500,"broker":"MetaTrader 5"}

Use null for missing fields. Return the best numeric value you can — don't leave numbers as strings.
Every value you return must be readable in the OCR text below. Never invent a symbol or a price.
If the text contains no trade, return every field as null.

OCR text:
"""
${String(extractedText).slice(0, 5000)}
"""

Return the JSON object describing the trade in the OCR text above:`;

  const data = await callAIForTradeExtraction(prompt, TIMEOUT_CONFIG.aiTimeout, budgetOptions(options));
  const content = data?.choices?.[0]?.message?.content?.trim();
  if (!content) return null;

  try {
    const jsonStr = stripJsonEnvelope(content);
    const parsed = JSON.parse(jsonStr);
    const mapped = {
      pair: parsed.pair && typeof parsed.pair === "string" ? parsed.pair.trim() : null,
      type: parsed.type && typeof parsed.type === "string" ? parsed.type.trim().toUpperCase() : null,
      // toNumberOrNull, not a strict typeof check: a model that returns
      // "28922.22" as a string would otherwise null every price, leaving the
      // result with nothing for the corroboration check below to match on.
      quantity: toNumberOrNull(parsed.quantity),
      entryPrice: toNumberOrNull(parsed.entryPrice),
      exitPrice: toNumberOrNull(parsed.exitPrice),
      profit: toNumberOrNull(parsed.profit),
      stopLoss: toNumberOrNull(parsed.stopLoss),
      takeProfit: toNumberOrNull(parsed.takeProfit),
      broker: parsed.broker && typeof parsed.broker === "string" ? parsed.broker.trim() : null,
      strikePrice: toNumberOrNull(parsed.strikePrice),
      optionType: parsed.optionType === "PE" || parsed.optionType === "CE" ? parsed.optionType : null,
      underlying: parsed.underlying && typeof parsed.underlying === "string" ? parsed.underlying.trim() : null,
    };
    if (!isCorroboratedByText(mapped, extractedText)) {
      logger.warn("[AI extraction] Forex result rejected — no extracted field appears in the OCR text", {
        pair: mapped.pair,
        entryPrice: mapped.entryPrice,
        exitPrice: mapped.exitPrice,
      });
      return null;
    }
    return options.includeRawResponse ? { ...mapped, rawResponse: content } : mapped;
  } catch (err) {
    logger.warn("[AI extraction] Forex JSON parse error", { error: err.message });
    return null;
  }
}

// Sector lookup for top liquid NSE stocks
const STOCK_SECTOR_MAP = {
  RELIANCE: "Oil & Gas", TCS: "IT", INFY: "IT", WIPRO: "IT", HCLTECH: "IT", TECHM: "IT", COFORGE: "IT",
  ICICIBANK: "Banking", HDFCBANK: "Banking", SBIN: "Banking", KOTAKBANK: "Banking", AXISBANK: "Banking", BANKBARODA: "Banking", PNB: "Banking", CANBK: "Banking",
  HDFC: "Finance", BAJFINANCE: "Finance", BAJAJFINSV: "Finance", MUTHOOTFIN: "Finance",
  HINDUNILVR: "FMCG", ITC: "FMCG", BRITANNIA: "FMCG", NESTLEIND: "FMCG",
  MARUTI: "Auto", TATAMOTORS: "Auto", M_M: "Auto", BAJAJ_AUTO: "Auto", HEROMOTOCO: "Auto", EICHERMOT: "Auto",
  SUNPHARMA: "Pharma", DRREDDY: "Pharma", CIPLA: "Pharma", DIVISLAB: "Pharma", AUROPHARMA: "Pharma",
  TATASTEEL: "Metals", HINDALCO: "Metals", JSWSTEEL: "Metals", SAIL: "Metals",
  NTPC: "Power", POWERGRID: "Power", ADANIGREEN: "Power", TATAPOWER: "Power",
  ONGC: "Oil & Gas", BPCL: "Oil & Gas", IOC: "Oil & Gas",
  BHARTIARTL: "Telecom", INDUSINDBK: "Banking", SHREECEM: "Cement", ULTRACEMCO: "Cement", GRASIM: "Cement",
  ADANIENT: "Conglomerate", ADANIPORTS: "Infrastructure", LT: "Infrastructure",
  ASIANPAINT: "Paints", BERGEPAINT: "Paints",
  ZOMATO: "Consumer Tech", PAYTM: "Consumer Tech", NYKAA: "Consumer Tech",
};

function detectSector(symbol) {
  if (!symbol) return "";
  const normalized = symbol.replace(/[-&]/g, "_").toUpperCase();
  return STOCK_SECTOR_MAP[normalized] || "";
}

async function extractEquityIntradayWithAI(extractedText, options = {}) {
  const cleanText = String(extractedText || "")
    .replace(/(\d):(\d{2})(?!\d)/g, "$1.$2")
    .replace(/\(?\s*[+\-]?\s*[\d,]+\.\d*\s*%\s*\)?/g, " ");
  if (!cleanText || cleanText.trim().length < 10) return null;

  const brokerHint = options.brokerHint ? `Broker: ${options.brokerHint}\n` : "";
  const ocrSlice = cleanText.slice(0, 4000);
  const prompt = `You are extracting Indian EQUITY (stock) trade data from broker app OCR text — both INTRADAY and DELIVERY/CNC — NOT options/F&O.
Return ONLY valid JSON, no markdown, no explanation.
${brokerHint}
CRITICAL: IGNORE any "Today's P&L", "Total Returns", "TOTAL RETURNS", "Total P&L", "Overall P&L", or any aggregate/summary line. These are NOT stock names.
Only extract individual company/stock rows.
Ignore all market index/header values such as NIFTY 50, NIFTY BANK, BANKNIFTY, SENSEX, index P&L, time, battery, network, navigation, and summary widgets.
For each stock row, find the stock symbol first, then use the nearest row-level P&L and LTP. Never assign index values to a stock.

This may be a Positions/Holdings/Closed-Trades page. Format per row: stock name, P&L, optionally Qty + Avg price + LTP/Mkt price.
If Avg shows "0.00" or "₹0.00" with Qty=0, the position is closed — set entryPrice=null, exitPrice=null, use the P&L shown for THAT ROW.
LTP (Last Traded Price) is NEVER the entry or exit price.

STOCK SYMBOL RULES:
- If stock name is already a known NSE ticker (all caps), keep it exactly: POWERGRID→POWERGRID, RELIANCE→RELIANCE, TCS→TCS, NTPC→NTPC, ONGC→ONGC, SBIN→SBIN, HDFCBANK→HDFCBANK.
- Convert full names: VEDANTA→VEDL, HDFC BANK→HDFCBANK, SHIPPING CORPORATION→SCI, VOLTAS→VOLTAS, INFOSYS→INFY, WIPRO→WIPRO, ICICI BANK→ICICIBANK, STATE BANK→SBIN, POWER GRID→POWERGRID, POWER GRID CORPORATION→POWERGRID, COFORGE→COFORGE, NIIT TECHNOLOGIES→COFORGE.
- Never extract "LT" from UI labels like "LTP" or "Total P&L". Use LT only when the stock row itself visibly says "LT" or "L&T".
- If you are not sure of the ticker, set stockSymbol to null. NEVER guess a ticker or invent an abbreviation. A wrong ticker is worse than null.

EXTRACTION RULES:
- displayName: the stock/company name EXACTLY as it appears in the text (e.g. "Hitachi Energy"). Copy it, do not translate it. Always fill this.
- stockSymbol: NSE ticker as above, or null if not sure.
- exchange: "NSE" or "BSE". "NSE EQ" → "NSE". Default "NSE".
- sharesQty: integer shares. null if Qty=0 or not shown.
- type: "BUY" for long/buy, "SELL" for short/sell. Default "BUY".
- entryPrice: avg buy price ₹. null if "₹0.00" or not shown.
- exitPrice: avg sell price ₹. null if not shown as explicit sell/close price.
- profit: realized P&L signed number in ₹ for THAT SPECIFIC STOCK ROW. Green/+ = positive, Red/- = negative. Indian lakh: "1,23,456"=123456. Strip ₹. "+1,554.60"=1554.60.
- productType: "MTF"/"Margin" → "MTF". "Delivery"/"CNC" → "DELIVERY". "Intraday"/"MIS" → "INTRADAY". Default "INTRADAY".
- broker: app name (Upstox/Zerodha/Angel One/Groww/Dhan/Fyers). null if not found.

Return ALL stock rows in "trades" array (top-level = first trade). Use null for missing fields.
The example below is illustrative only — its values are NOT your answer. Every value you return must be readable in the OCR text. If the text contains no stock row, return every field as null.

OCR text:
${ocrSlice}

JSON: {"stockSymbol":"POWERGRID","displayName":"POWERGRID","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":1554.60,"productType":"DELIVERY","broker":"Upstox","trades":[{"stockSymbol":"POWERGRID","displayName":"POWERGRID","exchange":"NSE","sharesQty":null,"type":"BUY","entryPrice":null,"exitPrice":null,"profit":1554.60,"productType":"DELIVERY"}]}`;

  const data = await callAIForTradeExtraction(prompt, TIMEOUT_CONFIG.aiTimeout, { preferGemini: true, ...budgetOptions(options) });
  const content = data?.choices?.[0]?.message?.content?.trim();
  if (!content) return null;

  const mapOne = (item) => ({
    ...equitySymbolFields(item),
    exchange: item.exchange === "BSE" ? "BSE" : "NSE",
    sharesQty: toNumberOrNull(item.sharesQty),
    type: item.type === "BUY" || item.type === "SELL" ? item.type : null,
    entryPrice: toNumberOrNull(item.entryPrice),
    exitPrice: toNumberOrNull(item.exitPrice),
    profit: toNumberOrNull(item.profit),
    productType: normalizeProductType(item.productType),
    broker: item.broker ?? null,
  });

  try {
    const jsonStr = stripJsonEnvelope(content);
    const parsed = JSON.parse(jsonStr);
    const main = mapOne(parsed);
    if (main.stockSymbol) main.sector = detectSector(main.stockSymbol);
    const trades = Array.isArray(parsed.trades)
      ? parsed.trades.map((t) => { const m = mapOne(t); if (m.stockSymbol) m.sector = detectSector(m.stockSymbol); return m; })
      : [];
    return options.includeRawResponse ? { ...main, trades, rawResponse: content } : { ...main, trades };
  } catch {
    try {
      const match = content.match(/\{[\s\S]*\}/);
      if (!match) return null;
      const parsed = JSON.parse(stripJsonEnvelope(match[0]));
      const main = mapOne(parsed);
      if (main.stockSymbol) main.sector = detectSector(main.stockSymbol);
      return { ...main, trades: [] };
    } catch {
      return null;
    }
  }
}

module.exports = {
  extractIndianTradeWithAI,
  extractEquityIntradayWithAI,
  extractTradeWithAI,
  extractTradeWithGeminiVision,
  extractTradeFromImage,
  toIsoDateOrNull,
  mapIndianVisionResult,
  normalizeProductType,
};
