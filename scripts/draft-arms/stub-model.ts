export type DraftStep = "draft" | "closing";

export type DraftModelRequest = {
  readonly step: DraftStep;
  readonly systemInstruction: string;
  readonly prompt: string;
};

export type DraftModel = (request: DraftModelRequest) => Promise<string>;

/** Deterministic fixture text. No network and no provider client. */
export function createStubModel(fixture: {
  readonly stubDraft: string;
  readonly stubClosing?: string;
}): DraftModel {
  return async (request) => {
    if (request.step === "closing") return fixture.stubClosing ?? "";
    return fixture.stubDraft;
  };
}
