/**
 * Text encodings for the web build: the browser counterpart of
 * src-tauri/src/encoding.rs. Files that aren't UTF-8 (or use CRLF) open as
 * ordinary text and are uploaded back the way they were found. The browser can
 * decode many encodings but only encodes UTF-8, so writing covers UTF-8,
 * UTF-16, and the single-byte code pages; detection is simpler than the
 * desktop's and settles on windows-1252 when a file isn't Unicode.
 */

export interface Format {
  /** WHATWG label, plus " BOM" for UTF-8 files that carry one */
  encoding: string;
  eol: "LF" | "CRLF" | "CR";
}

export const UTF8: Format = { encoding: "UTF-8", eol: "LF" };

function detect(bytes: Uint8Array): string {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return "UTF-8 BOM";
  if (a === 0xff && b === 0xfe) return "UTF-16LE";
  if (a === 0xfe && b === 0xff) return "UTF-16BE";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "UTF-8";
  } catch {
    return "windows-1252"; // maps every byte, so nothing is lost
  }
}

export function decode(buf: ArrayBuffer, forced?: string): { text: string; format: Format } {
  const bytes = new Uint8Array(buf);
  const encoding = forced ?? detect(bytes);
  let raw: string;
  try {
    // fatal: a lossy decode would be written back by the next autosave
    raw = new TextDecoder(encoding.replace(" BOM", ""), { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`this file is not valid ${encoding} text`);
  }
  const crlf = raw.split("\r\n").length - 1;
  const lf = raw.split("\n").length - 1 - crlf;
  const cr = raw.split("\r").length - 1 - crlf;
  const eol = crlf > lf && crlf >= cr ? "CRLF" : cr > lf ? "CR" : "LF";
  return { text: raw.replace(/\r\n?/g, "\n"), format: { encoding, eol } };
}

/** Bytes for upload, or null when the text has characters `format` lacks. */
export function encode(text: string, format: Format): Uint8Array | null {
  const body = format.eol === "LF" ? text : text.replace(/\n/g, format.eol === "CRLF" ? "\r\n" : "\r");
  const { encoding } = format;
  if (encoding.startsWith("UTF-8")) {
    return new TextEncoder().encode((encoding.endsWith("BOM") ? "\ufeff" : "") + body);
  }
  if (encoding.startsWith("UTF-16")) {
    const out = new DataView(new ArrayBuffer(2 * (body.length + 1)));
    const little = encoding === "UTF-16LE";
    out.setUint16(0, 0xfeff, little);
    for (let i = 0; i < body.length; i++) out.setUint16(2 * i + 2, body.charCodeAt(i), little);
    return new Uint8Array(out.buffer);
  }
  // a single-byte code page: invert its decoder
  const decoder = new TextDecoder(encoding);
  const byChar = new Map<string, number>();
  for (let b = 0; b < 256; b++) byChar.set(decoder.decode(new Uint8Array([b])), b);
  const out = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) {
    const b = byChar.get(body[i]);
    if (b === undefined) return null;
    out[i] = b;
  }
  return out;
}
