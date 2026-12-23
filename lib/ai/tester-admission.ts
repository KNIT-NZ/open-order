import { defaultAdmissionStore, type AdmissionStore } from "./admission-store";

/**
 * Shared quota admission for OPEN ORDER's opt-in zero-billed tester lane.
 * Every Gemini SDK client construction is preceded by a reservation.
 * No session, prompt, IP, identifier or user data is stored by the counter.
 *
 * This is a capacity boundary, NOT the billing guarantee: the key must belong
 * to a dedicated unbilled Free Tier Gemini project. The counter is a separate
 * store, not the corpus database. A missing store fails closed.
 */
export async function reserveTesterModelAttempt(store?: AdmissionStore): Promise<void> {
  if (process.env.OPEN_ORDER_INFERENCE_MODE?.trim() !== "zero-billed-test") {
    return;
  }

  // A missing store, a store error, or an exhausted counter must never
  // silently become an unmetered provider call. Keep store errors private.
  try {
    const admission = store ?? defaultAdmissionStore();
    if (await admission.tryAdmit() === true) return;
  } catch {
    // Fail closed, including when the store is missing or unreachable.
  }

  throw new Error(
    "OPEN ORDER testing capacity is temporarily exhausted or unavailable. Please try again later.",
  );
}
