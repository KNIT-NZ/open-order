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

The card-layout selector adds no other card wording. The debug-snapshot control, a lone “(1)” marker, and the finished progress card are hidden rather than reworded.

## Withheld card

Collected for later approval. These strings are not approved for live serving.

They appear only when `OPEN_ORDER_WITHHELD_CARD` is exactly `1`. With that selector off, the card does not show them. The selector does not change selection, retrieval, or a served answer.

The approved withheld notice, the not-verified status, its approved explanation, and the edition line are unchanged. The not-held next step reuses the existing coverage sentence and is not a new string.

| Wording | Location | Shown when |
| --- | --- | --- |
| Open Order does not hold {named source}. | Withheld card, case line | The question asks about a source on the coverage not-held list. `{named source}` is that coverage-list phrase. |
| Open Order did not give a checked answer to this question. It still holds the Standing Orders 2026 and Speakers' Rulings 2023. | Withheld card, case line | The question is not the not-held case. This is the default. |
| Search the Standing Orders and Speakers' Rulings in Open Order, or read the official sources. | Withheld card, next step | The default case. |
| Ask again, or search the Standing Orders and Speakers' Rulings in Open Order. | Unfinished card, next step | The answer did not finish before the response deadline. That card is not either withheld case. |
| What Open Order holds | Link to `/sources` | The not-held case. |
| Ask about the Standing Orders instead | Control | The not-held case. It returns to the question box and does not rewrite the question. |
| Search Open Order | Control | The default case, and the unfinished card. It opens Open Order's own search. |
| Official Standing Orders | Link | The default case, and only when `/sources` already links that official page. |
| Official Speakers' Rulings | Link | The default case, and only when `/sources` already links that official page. |
| Ask again | Control | The default case, and the unfinished card. It returns to the question box and leaves the question there. |

No official publisher URL is settled for a not-held source, so the card does not show an "Open the official {named source}" link. A passing mention of a not-held source is not the not-held case. The default case does not say that no held provision governs.
