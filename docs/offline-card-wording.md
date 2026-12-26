# Offline card wording

Collected for later approval. These strings are not approved for live serving.

They appear only when `OPEN_ORDER_CARD_LAYOUT` is exactly `1`. With the selector off, the card does not show them.

| Wording | Location | Shown when |
| --- | --- | --- |
| Checks did not run. | Withheld card, status explanation | The check did not run. |
| Checks did not finish. | Withheld card, status explanation | The check did not finish. |
| Checks did not pass. | Withheld card, status explanation | The check did not pass. |
| Check the official Standing Orders and Speakers’ Rulings, or ask the Office of the Clerk. | Withheld card, after the status line | A withheld card. Reused from the existing outage options line. |
| The asked-for source is outside what Open Order holds. | Withheld card, after the next step | The question asks for a source Open Order does not hold. |
| plan and diagnostics | Diagnostics section title | A withheld card, once. Reused from the existing diagnostics hint, in place of “How this answer was built”. The hint is not repeated. |
| Diagnostics, not authorities. | Closed diagnostics section, before ranked retrieval lines | A served card that has ranked retrieval diagnostics. |

No other card wording is added. The debug-snapshot control, a lone “(1)” marker, and the finished progress card are hidden rather than reworded.
