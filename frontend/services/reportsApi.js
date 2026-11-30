import apiClient from "@/services/apiClient";

const WEEKLY_GENERATE_TIMEOUT_MS = 130_000;

export const listWeeklyReports = async (limit = 12, marketType = "Forex") => {
  return apiClient.get(
    `/reports/weekly?limit=${encodeURIComponent(limit)}&marketType=${encodeURIComponent(marketType)}`
  );
};

export const getWeeklyReport = async (id) => {
  return apiClient.get(`/reports/weekly/${id}`);
};

export const generateWeeklyFeedbackNow = async (marketType = "Forex") => {
  return apiClient.post(
    `/reports/weekly/generate-now?marketType=${encodeURIComponent(marketType)}`,
    undefined,
    {
      skipRateLimitRetry: true,
      timeout: WEEKLY_GENERATE_TIMEOUT_MS,
    }
  );
};


// Monthly Report Card (Starter and up). month: YYYY-MM (default: last month).
export const getReportCard = async ({ month, marketType = "Forex" } = {}) => {
  const qs = new URLSearchParams({ marketType });
  if (month) qs.set("month", month);
  return apiClient.get(`/reports/report-card?${qs.toString()}`);
};

// Free AI Leak Scan (build-plan job 13). Up to 10 screenshot reads run inside
// one request, so it gets a long timeout.
const LEAK_SCAN_TIMEOUT_MS = 180_000;

export const getLeakScan = async () => apiClient.get("/leak-scan");

export const runLeakScan = async ({ files, marketType }) => {
  const { compressImages } = await import("@/utils/imageCompression");
  const compressed = await compressImages(Array.from(files || []));
  const formData = new FormData();
  formData.append("marketType", marketType);
  compressed.forEach((f) => formData.append("images", f));
  return apiClient.post("/leak-scan", formData, {
    timeout: LEAK_SCAN_TIMEOUT_MS,
    skipRateLimitRetry: true,
    headers: { "Content-Type": "multipart/form-data" },
  });
};

// AI Pre-market Plan (Pro and up). The first view of the day may make one AI
// call on the server.
export const getPremarketPlan = async (market = "Forex") =>
  apiClient.get(`/premarket-plan?market=${encodeURIComponent(market)}`, { timeout: 35000 });

// AI Monthly Coach Letter (Elite). The first read of a month may make one AI
// call on the server.
export const getCoachLetter = async ({ month, marketType = "Forex" } = {}) => {
  const qs = new URLSearchParams({ marketType });
  if (month) qs.set("month", month);
  return apiClient.get(`/reports/coach-letter?${qs.toString()}`, { timeout: 65000 });
};
