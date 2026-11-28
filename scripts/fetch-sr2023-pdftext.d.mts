export const SR2023_URL: string;
export const SR2023_PDF_SHA256: string;
export const DOWNLOAD_TIMEOUT_MS: number;
export function textHashDecision(hash: string): "accepted" | "rejected";
export function pinnedPdftotext(pdf: Buffer, pdftotextImpl?: (pdf: Buffer) => Buffer): Buffer;
export function downloadPinnedText(options?: {
  fetchImpl?: (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status?: number; arrayBuffer: () => Promise<ArrayBuffer | Buffer> }>;
  pdftotextImpl?: (pdf: Buffer) => Buffer;
}): Promise<Buffer>;
export function publishPinnedText(pdf: Buffer, out: string): Buffer;
export function discardPartial(out: string): void;
