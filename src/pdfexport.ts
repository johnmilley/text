/**
 * Turning a finished HTML document into a PDF. Linux writes the file directly
 * (src-tauri/src/pdf.rs); everywhere else the system print dialog does it,
 * through its "Save as PDF".
 */

import * as api from "./api";
import { isTauri } from "./platform";

export const writesPdfDirectly =
  isTauri && /Linux/i.test(navigator.platform) && !/Android/i.test(navigator.userAgent);

export type Paper = "letter" | "a4";

/** The configured page size, or the one the user's region prints on. */
export function paperSize(configured: string): Paper {
  if (configured === "letter" || configured === "a4") return configured;
  const region = new Intl.Locale(navigator.language || "en-US").maximize().region ?? "US";
  return ["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PA", "DO", "PR"].includes(region)
    ? "letter"
    : "a4";
}

/** Open the print dialog on an HTML document, once its images are ready. */
export async function printDocument(html: string): Promise<void> {
  document.getElementById("print-frame")?.remove(); // the last one, if its dialog never reported back
  const frame = document.createElement("iframe");
  frame.id = "print-frame";
  frame.setAttribute("style", "position:fixed;right:0;bottom:0;width:0;height:0;border:0;");
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  // a broken image rejects; print without it rather than not at all
  await Promise.all(Array.from(doc.images, (img) => img.decode().catch(() => {})));
  await doc.fonts?.ready;
  const win = frame.contentWindow!;
  win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 0));
  win.focus();
  win.print();
}

/** Print a document to a printer: the GTK dialog on Linux (the app window's own
 * print would take the whole UI with it), the system dialog elsewhere.
 * Resolves to `false` only when the user cancelled and we could tell. */
export async function printToPrinter(html: string, paper: Paper, margin?: number): Promise<boolean> {
  if (writesPdfDirectly) return api.printHtml(html, paper, margin);
  await printDocument(html);
  return true;
}

export const writePdf = (html: string, dest: string, paper: Paper, margin?: number) =>
  api.exportPdf(html, dest, paper, margin);
