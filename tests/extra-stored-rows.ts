import { readFileSync } from "node:fs";
import { useExtraStoredRows } from "../lib/ai/structured-authority";

const ROWS_ENV = "OPEN_ORDER_STORED_ROWS_EXTRA";

export function applyExtraStoredRows(): void {
  const file = process.env[ROWS_ENV] || "";
  useExtraStoredRows(file ? JSON.parse(readFileSync(file, "utf8")) : []);
}
