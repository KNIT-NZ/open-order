export const SR2023_URL: string;
export const SR2023_PDF_SHA256: string;
export const DOWNLOAD_TIMEOUT_MS: number;
export function pinnedTextHashes(): string[];
export function textHashDecision(hash: string, accepted?: readonly string[]): "accepted" | "rejected";
export function pinnedPdftotext(
  pdf: Buffer,
  pdftotextImpl?: (pdf: Buffer) => Buffer,
  options?: { acceptedPdfHash?: string; acceptedTextHashes?: readonly string[] },
): Buffer;
export function downloadPinnedText(options?: {
  fetchImpl?: (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status?: number; arrayBuffer: () => Promise<ArrayBuffer | Buffer> }>;
  pdftotextImpl?: (pdf: Buffer) => Buffer;
  acceptedPdfHash?: string;
  acceptedTextHashes?: readonly string[];
}): Promise<Buffer>;
export function publishBuffer(text: Buffer, out: string): Buffer;
export function publishPinnedText(pdf: Buffer, out: string): Buffer;
export function discardPartial(out: string): void;
