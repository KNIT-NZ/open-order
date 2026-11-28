export const SR2023_URL: string;
export const SR2023_PDF_SHA256: string;
export const DOWNLOAD_TIMEOUT_MS: number;
export function pinnedPdftotext(pdf: Buffer): Buffer;
export function publishPinnedText(pdf: Buffer, out: string): Buffer;
export function discardPartial(out: string): void;
