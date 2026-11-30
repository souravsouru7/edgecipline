import apiClient from "./apiClient";
import { API_URL } from "@/config/api";
import { unwrap } from "@/features/mentor-share/mentorView.mjs";

// Mentor Share (Elite). Owner calls go through apiClient (logged in).
export const listMentorLinks = () => apiClient.get("/mentor-share");
export const createMentorLink = (body) => apiClient.post("/mentor-share", body);
export const revokeMentorLink = (id) => apiClient.delete(`/mentor-share/${encodeURIComponent(id)}`);

// The mentor's view is public: plain fetch, no auth header and no
// redirect-to-login on errors. Throws { status, code, message } on failure.
export async function getSharedJournal(token) {
  const res = await fetch(`${API_URL}/mentor-share/view?t=${encodeURIComponent(token)}`, {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok) {
    const err = new Error(body?.error?.message || body?.message || "This link is not available.");
    err.status = res.status;
    err.code = body?.error?.code || body?.errorCode || null;
    throw err;
  }
  return unwrap(body);
}
