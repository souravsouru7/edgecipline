// Image sharing shared by the Trading DNA card and the Monthly Report Card.
// Web: Web Share API with the PNG, or a download when the browser can't
// share files. Android/iOS app: the WebView has no Web Share API and ignores
// <a download>, so the image goes to the app cache and out through the system
// share sheet (which also offers Save to Photos / Files).

import { toPng } from "html-to-image";

export function isNativeApp() {
  return typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());
}

export function downloadDataUrl(dataUrl, filename) {
  const link = document.createElement("a");
  link.download = filename;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function shareImageNatively(dataUrl, filename, { title, text, dialogTitle = "Share" }) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  // cache/images/ is the folder Android's FileProvider exposes
  // (res/xml/file_paths.xml), so the share target can read the file.
  const written = await Filesystem.writeFile({
    path: `images/${filename}`,
    data: dataUrl.split(",")[1] || "",
    directory: Directory.Cache,
    recursive: true,
  });
  await Share.share({ title, text, files: [written.uri], dialogTitle });
}

// PNG of a DOM node. html-to-image doesn't wait for web fonts; without the
// wait the first capture can fall back to the system font.
export async function renderNodePng(node, { pixelRatio = 2, backgroundColor = "#0F1923" } = {}) {
  if (!node) throw new Error("Share card not ready");
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Non-fatal.
    }
  }
  // Same for images (the logo): wait until they're decoded.
  await Promise.all(Array.from(node.querySelectorAll?.("img") || []).map((img) => img.decode?.().catch(() => {})));
  return toPng(node, { pixelRatio, cacheBust: true, backgroundColor });
}

/**
 * Share a PNG the best way this device allows.
 * @returns {"shared"|"downloaded"|"cancelled"}
 */
export async function shareImage(dataUrl, filename, { title, text, dialogTitle }) {
  try {
    if (isNativeApp()) {
      await shareImageNatively(dataUrl, filename, { title, text, dialogTitle });
      return "shared";
    }
    const blob = await dataUrlToBlob(dataUrl);
    const file = new File([blob], filename, { type: "image/png" });
    if (!navigator.canShare?.({ files: [file] })) {
      downloadDataUrl(dataUrl, filename);
      return "downloaded";
    }
    await navigator.share({ files: [file], title, text });
    return "shared";
  } catch (err) {
    if (err?.name === "AbortError" || /cancel/i.test(err?.message || "")) return "cancelled";
    throw err;
  }
}
