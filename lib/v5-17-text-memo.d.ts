export const TEXT_MEMO_MAX_ENTRIES: number;
export const TEXT_MEMO_MAX_CHARS: number;

export type TextMemo = {
  normalize: Map<string, string>;
  canonical: Map<string, string>;
  chars: number;
};

export function createTextMemo(): TextMemo;
export function activeTextMemo(): TextMemo | null;
export function withTextMemo<T>(run: () => T): T;
export function rememberText(memo: TextMemo, map: Map<string, string>, key: string, value: string): void;
