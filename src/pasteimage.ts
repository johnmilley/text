/**
 * Getting pictures out of a paste.
 *
 * Desktop browsers put a copied image in `clipboardData.files`. iOS does so
 * only sometimes: a photo copied in Photos arrives as a file, but one copied
 * from a web page or another app may come as a scrap of HTML around an <img>,
 * as a bare address, or as an event with nothing in it at all. For those the
 * async clipboard API still has the pixels, and Safari allows reading it
 * without asking while a paste is being handled.
 */

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|avif|tiff?|heic|heif|svg)$/i;
const isImage = (f: File) => f.type.startsWith("image/") || (!f.type && IMAGE_NAME.test(f.name));

/** Every image the event carries as a file (several photos can be copied). */
export function imageFiles(cb: DataTransfer): File[] {
  const files = [...cb.files].filter(isImage);
  if (files.length) return files;
  return [...cb.items]
    .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
    .map((it) => it.getAsFile())
    .filter((f): f is File => !!f);
}

export interface FoundImage {
  blobs: Blob[];
  /** what to insert when there are no pixels to be had, "" for nothing */
  text: string;
}

/**
 * For a paste without image files: null when it is ordinary text, otherwise a
 * promise of the image it stands for. Call it straight from the paste event;
 * the clipboard may only be read while that is running.
 */
export function hiddenImage(cb: DataTransfer): Promise<FoundImage> | null {
  const plain = cb.getData("text/plain").trim();
  const uri = cb.getData("text/uri-list").trim();
  const html = cb.getData("text/html");
  const body = html ? new DOMParser().parseFromString(html, "text/html").body : null;
  body?.querySelectorAll("style, script").forEach((el) => el.remove());
  const srcs = [...(body?.querySelectorAll("img") ?? [])].map((i) => i.getAttribute("src") ?? "");
  const onlyPictures = srcs.length > 0 && !body!.textContent!.trim();
  if (!onlyPictures && (html || plain)) return null;

  const reading = navigator.clipboard?.read?.().catch(() => []) ?? Promise.resolve([]);
  return (async () => {
    const blobs: Blob[] = [];
    for (const item of await reading) {
      const type = item.types.find((t) => t.startsWith("image/"));
      const blob = type && (await item.getType(type).catch(() => null));
      if (blob) blobs.push(blob);
    }
    if (!blobs.length) {
      for (const src of srcs) {
        // drawn rather than fetched: the page's policy lets images load from
        // blob: and data: but not requests
        if (/^(blob|data):/i.test(src)) {
          const blob = await redraw(src, "image/png").catch(() => null);
          if (blob) blobs.push(blob);
        }
      }
    }
    const remote = srcs.filter((s) => /^https?:/i.test(s)).map((s) => `![](${s})`);
    return { blobs, text: remote.join("\n") || uri || plain };
  })();
}

/** iOS refuses larger canvases. */
const MAX_PIXELS = 16_000_000;

async function redraw(src: string, type: string): Promise<Blob> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (img.naturalWidth * img.naturalHeight)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(img.naturalWidth * scale);
  canvas.height = Math.floor(img.naturalHeight * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not convert image"))), type, 0.92),
  );
}

/** iPhone photos can arrive as HEIC, which most other apps can't show. Turn
 * those into JPEG; everything else is kept byte for byte. */
export async function portable(blob: Blob): Promise<Blob> {
  const name = blob instanceof File ? blob.name : "";
  if (!/hei[cf]|tiff/i.test(blob.type) && !/\.(hei[cf]|tiff?)$/i.test(name)) return blob;
  const url = URL.createObjectURL(blob);
  try {
    return await redraw(url, "image/jpeg");
  } catch {
    return blob; // can't be decoded here: better the original than nothing
  } finally {
    URL.revokeObjectURL(url);
  }
}
