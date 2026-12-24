import { bundledCorpusEnabled } from "../corpus/selector";
import { defaultAdmissionStore, type AdmissionStore } from "./admission-store";

/**
 * Shared quota admission for OPEN ORDER's opt-in zero-billed tester lane.
 * Every Gemini SDK client construction is preceded by a reservation.
 * No session, prompt, IP, identifier or user data is stored by the counter.
 *
 * This is a capacity boundary, NOT the billing guarantee: the key must belong
 * to a dedicated unbilled Free Tier Gemini project.
 *
 * While the bundled corpus is off, the counter is the corpus database function
 * public.open_order_try_admit_inference(). While it is on, the counter is the
 * separate shared store. A missing store, a store error, a database error, or
 * an exhausted window does not admit an attempt.
 */
export async function reserveTesterModelAttempt(store?: AdmissionStore): Promise<void> {
  if (process.env.OPEN_ORDER_INFERENCE_MODE?.trim() !== "zero-billed-test") {
    return;
  }

  // An error or an exhausted counter must never silently become an unmetered
  // provider call. Keep store and database errors private.
  try {
    if (bundledCorpusEnabled()) {
      const admission = store ?? defaultAdmissionStore();
      if (await admission.tryAdmit() === true) return;
    } else {
      const { db } = await import("../db");
      const result = await db.query<{ allowed: boolean }>(
        "SELECT public.open_order_try_admit_inference() AS allowed",
      );
      if (result.rows.length === 1 && result.rows[0]?.allowed === true) return;
    }
  } catch {
    // Fail closed, including when the database or the store is unreachable.
  }

  throw new Error(
    "OPEN ORDER testing capacity is temporarily exhausted or unavailable. Please try again later.",
  );
}
