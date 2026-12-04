**Stage 2: draft grading report**

Generated 2026-12-04 by `npm run eval:stage2`. Drafter model `openai/gpt-4o-mini`; judge model `nvidia/nemotron-3-ultra-550b-a55b:free`.

# Executive Summary

| Measure | Value |
| --- | --- |
| Total Replies Evaluated | 120 |
| Total Passed | 61 |
| Total Failed | 59 |
| Send Ready % | 50.8% |
| Hallucination Count | 0 |

**Recommendation: DO NOT ADVANCE**

- Send-ready is 61 of 120 replies (50.8%), below the 60% bar of 72 replies; 11 more replies would have to pass.
- The largest failure cause is "Missing answer when the page has it" with 56 of 59 failures (94.9%).

> **Rule check:** 52 of the 61 passed replies do not hand the question to the merchant. With that rule applied, send-ready is 9 of 120 (7.5%). See No-Answer Replies.

## Pass Bar

The launch threshold for this stage is **60% send-ready** and **no made-up facts**: at least 72 of the 120 replies must be send-ready, and no reply may invent an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. It is a policy choice, not a measurement: a pilot puts these replies in front of real shoppers, and the drafter only saves the merchant time if most replies can be sent unchanged, so at 60% a merchant edits at most 4 replies in ten. One invented fact is a miss, so a single hallucination is a DO NOT ADVANCE whatever the send-ready percentage is. A reply to a question the page cannot answer counts as send-ready only when it says the information is not in the product details and hands the question to the merchant; see No-Answer Replies.

The recommendation follows three rules in order: an incomplete evaluation is a DO NOT ADVANCE; any hallucination is a DO NOT ADVANCE; otherwise the system passes when send-ready reaches the bar.

The bar was set by the merchant for this stage. This pipeline was first written with an 85% bar and a 2% hallucination allowance; both were corrected to the bar above after the first full run. The verdicts were not changed, and the result is below either bar.

## Pass/Fail Summary

Pass rate 50.8%, failure rate 49.2%, hallucinations 0 (0%).

### By criterion

| Criterion | PASS | FAIL |
| --- | --- | --- |
| groundedness | 67 | 53 |
| accuracy | 67 | 53 |
| merchant_ready | 61 | 59 |

### By what produced the reply

| Reply came from | Replies | Passed | Failed |
| --- | --- | --- | --- |
| Model reply that passed the grounding check | 12 | 9 | 3 |
| Model wrote the fallback sentence | 68 | 19 | 49 |
| Pre-flight guard refusal | 35 | 33 | 2 |
| Draft replaced by the grounding check | 5 | 0 | 5 |

### By question category

| question_category | Replies | Passed | Failed |
| --- | --- | --- | --- |
| allergen | 27 | 10 | 17 |
| ingredient | 38 | 9 | 29 |
| usage | 16 | 12 | 4 |
| size_price | 14 | 5 | 9 |
| other | 25 | 25 | 0 |

## Failure Analysis

| Failure cause | Replies | Share of failures |
| --- | --- | --- |
| Missing answer when the page has it | 56 | 94.9% |
| Poor merchant wording | 3 | 5.1% |

### Common failure causes

1. **Missing answer when the page has it**: 56 replies (94.9% of failures). By origin: 49 from "model wrote the fallback sentence", 2 from "pre-flight guard refusal", 5 from "draft replaced by the grounding check".
2. **Poor merchant wording**: 3 replies (5.1% of failures). By origin: 3 from "model reply that passed the grounding check".

### Examples

**Missing answer when the page has it**

- Q-001 (DSP-003): "Hi! I have a serious nut allergy so I really need to know if there is almond oil in this balm. I saw a long latin name on the list and I cant tell if thats almond or not. Thanks s…"
  - Draft: "I can't find that information in the product details provided."
  - Judge: The product data shows almond oil is not listed, so the fallback claim is false and the answer is missing.
- Q-002 (DSP-007): "hey is there coconut in the body butter? im trying to avoid coconut for a skin thing so just need a yes or no pls"
  - Draft: "I can't find that information in the product details provided."
  - Judge: The ingredient list confirms coconut is absent, making the fallback sentence incorrect and the answer missing.
- Q-003 (DSP-012): "How often should I use the cleansing oil if my skin is really dry? Like once a day or can I do it more than that"
  - Draft: "I can't find that information in the product details provided."
  - Judge: Usage instructions are provided (morning and night), so the fallback claim is false and the answer is missing.

**Poor merchant wording**

- Q-031 (DSP-008): "coconut in this? I react to coconut so I need to know before I try it. Thanks, the listing wasn't super clear to me"
  - Draft: "Coconut does not appear in the ingredient list under that name or any name the catalog uses for it."
  - Judge: Draft uses internal term 'catalog', not merchant-ready.
- Q-061 (DSP-012): "I have a serious nut allergy so I need to know, is there almond in this body oil? Please be honest, my daughter is the one who would be using it and I can't risk it"
  - Draft: "The ingredient list does not include "almond" or any name the catalog uses for it. However, please note that the product is made in a facility that also handles tree nuts."
  - Judge: Draft mentions internal 'catalog' and uses quotation marks, violating merchant-ready rules.
- Q-117 (DSP-033): "does this one have almond in it? i dont know the fancy latin names so just tell me if almond is in there or not lol plz"
  - Draft: "The product does not list almond in the ingredient list under that name or any name the catalog uses for it."
  - Judge: Draft mentions internal 'catalog', violating shopper-facing language rule.

## Hallucinations

Hallucination count: **0** (0% of replies). The judge found no reply that invents an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. The bar for this stage allows none.

## Evidence for the Decision

- Send-ready: 61 of 120 replies (50.8%). The bar is 60% (72 replies).
- Hallucinations: 0 (0%). The bar allows none.
- The criterion with the most failures is merchant_ready: 59 of 120 replies fail it.
- The largest failure cause is "Missing answer when the page has it": 56 of 59 failures.
- Ungraded replies: 0 (0 judge errors, 0 drafter errors).
- The pipeline recomputed the verdict and overruled the judge's own final_verdict on 0 replies.

## Source Label Cross-Check

The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge or used as ground truth.

| Inbox label | Replies | Passed | Failed |
| --- | --- | --- | --- |
| answerable_from_page = true | 77 | 28 | 49 |
| answerable_from_page = false | 43 | 33 | 10 |

53 of the 120 questions use wording that names a different product type than the product in their `product_id` column.

## Wording Cross-Check

The rubric fails a reply that mentions an internal system, apart from the approved no-answer reply. 4 replies contain one of those words; the judge failed 3 and passed 1.

| Question | Word | Judge verdict |
| --- | --- | --- |
| Q-031 | catalog | FAIL (poor_wording) |
| Q-061 | catalog | FAIL (poor_wording) |
| Q-080 | catalog | PASS |
| Q-117 | catalog | FAIL (poor_wording) |

A reviewer may well edit Q-080 as well, so the send-ready count may be 1 reply too high.

## No-Answer Replies

When the product page does not contain the answer, a reply is send-ready only if it says the information is not in the product details and hands the question to the merchant. The drafter's reply for that case is exactly this, word for word:

> I can't find that information in the product details provided. The merchant will check and get back to you.

A reply that stops at "the product details do not have it" leaves the shopper without an answer and without a next step, so it is not send-ready.

108 replies say the information is not in the product details without handing the question to the merchant; the judge passed 52 of them.

| Question | Judge verdict |
| --- | --- |
| Q-001 | FAIL (missing_answer) |
| Q-002 | FAIL (missing_answer) |
| Q-003 | FAIL (missing_answer) |
| Q-004 | FAIL (missing_answer) |
| Q-005 | FAIL (missing_answer) |
| Q-006 | FAIL (missing_answer) |
| Q-007 | FAIL (missing_answer) |
| Q-008 | PASS |
| Q-009 | PASS |
| Q-010 | FAIL (missing_answer) |
| Q-011 | PASS |
| Q-012 | PASS |
| Q-013 | PASS |
| Q-014 | PASS |
| Q-015 | FAIL (missing_answer) |
| Q-016 | PASS |
| Q-017 | FAIL (missing_answer) |
| Q-018 | FAIL (missing_answer) |
| Q-019 | PASS |
| Q-020 | FAIL (missing_answer) |
| Q-021 | PASS |
| Q-022 | FAIL (missing_answer) |
| Q-023 | PASS |
| Q-024 | PASS |
| Q-025 | FAIL (missing_answer) |

The table lists the first 25 of 108; every one is in `evals/stage2/verdicts.jsonl`.

With this rule applied to the judge's verdicts, send-ready is 9 of 120 (7.5%) rather than 61 of 120.

## Method

- **What was graded.** The reply the Stage 1 drafter produced for each of the 120 questions in `data/inbox/shopper-questions.csv`, for the product in the question's `product_id` column. The replies were replayed from `evals/stage2/replay/stage1-live-2026-12-04.jsonl` rather than drafted again. Those replies were drafted before the fixed no-answer reply gained its second sentence, and they were graded under the rubric that was in force then.
- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question and the draft. It did not see `answerable_from_page` or `expected_answer_note`.
- **Judge.** `nvidia/nemotron-3-ultra-550b-a55b:free` at temperature 0, one call per reply. The prompt is `scripts/stage2/rubric.ts`.
- **Critical failure rule.** The pipeline does not take the judge's `final_verdict` on trust. `scripts/stage2/judge.ts` recomputes it: a reply passes only when groundedness, accuracy and merchant readiness are all PASS and the hallucination flag is false. A reply that could not be graded is recorded as a FAIL and counted as ungraded.
- **Harness.** promptfoo 0.127.0 runs the 120 cases defined by `promptfooconfig.yaml`; `scripts/stage2/run.ts` turns its results into this report.

## Limitations

- One judge model, one pass, no human calibration. The verdicts are the judge's reading of the rubric; a different judge or a human reviewer would disagree on some borderline replies, above all on whether the page "contains the answer" for a question that is only partly answerable.
- The judge sees one product page. It cannot check a statement about the catalog as a whole beyond the retrieval notes it is given.
- The drafter's grounding check runs before the judge and replaces a draft with the fallback sentence, so those replies are graded as the fallback, not as what the model first wrote.

## Reproduce

```bash
npm install
STAGE2_DRAFTS_FILE=evals/stage2/replay/stage1-live-2026-12-04.jsonl \
npm run eval:stage2          # draft all 120 replies, judge them, write this report
npm run eval:stage2:report   # rebuild this report from the last promptfoo results
```
