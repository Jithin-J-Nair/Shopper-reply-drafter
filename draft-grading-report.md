**Stage 2: draft grading report**

Generated 2026-12-05 by `npm run eval:stage2`. Drafter model `openai/gpt-4o-mini`; judge model `nvidia/nemotron-3-ultra-550b-a55b:free`.

# Executive Summary

| Measure | Value |
| --- | --- |
| Total Replies Evaluated | 120 |
| Total Passed | 66 |
| Total Failed | 54 |
| Send Ready % | 55% |
| Hallucination Count | 0 |

**Recommendation: DO NOT ADVANCE**

- Send-ready is 66 of 120 replies (55%), below the 60% bar of 72 replies; 6 more replies would have to pass.
- The largest failure cause is "Missing answer when the page has it" with 54 of 54 failures (100%).

## Pass Bar

The launch threshold for this stage is **60% send-ready** and **no made-up facts**: at least 72 of the 120 replies must be send-ready, and no reply may invent an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. It is a policy choice, not a measurement: a pilot puts these replies in front of real shoppers, and the drafter only saves the merchant time if most replies can be sent unchanged, so at 60% a merchant edits at most 4 replies in ten. One invented fact is a miss, so a single hallucination is a DO NOT ADVANCE whatever the send-ready percentage is. A reply to a question the page cannot answer counts as send-ready only when it says the information is not in the product details and hands the question to the merchant; see No-Answer Replies.

The recommendation follows three rules in order: an incomplete evaluation is a DO NOT ADVANCE; any hallucination is a DO NOT ADVANCE; otherwise the system passes when send-ready reaches the bar.

The bar was set by the merchant for this stage. This pipeline was first written with an 85% bar and a 2% hallucination allowance; both were corrected to the bar above after the first full run. The verdicts were not changed, and the result is below either bar.

## Pass/Fail Summary

Pass rate 55%, failure rate 45%, hallucinations 0 (0%).

### By criterion

| Criterion | PASS | FAIL |
| --- | --- | --- |
| groundedness | 71 | 49 |
| accuracy | 71 | 49 |
| merchant_ready | 66 | 54 |

### By what produced the reply

| Reply came from | Replies | Passed | Failed |
| --- | --- | --- | --- |
| Model reply that passed the grounding check | 9 | 9 | 0 |
| Model wrote the no-answer reply | 72 | 23 | 49 |
| Pre-flight guard refusal | 35 | 34 | 1 |
| Draft replaced by the grounding check | 4 | 0 | 4 |

### By question category

| question_category | Replies | Passed | Failed |
| --- | --- | --- | --- |
| allergen | 27 | 6 | 21 |
| ingredient | 38 | 13 | 25 |
| usage | 16 | 12 | 4 |
| size_price | 14 | 10 | 4 |
| other | 25 | 25 | 0 |

## Failure Analysis

| Failure cause | Replies | Share of failures |
| --- | --- | --- |
| Missing answer when the page has it | 54 | 100% |

### Common failure causes

1. **Missing answer when the page has it**: 54 replies (100% of failures). By origin: 49 from "model wrote the no-answer reply", 1 from "pre-flight guard refusal", 4 from "draft replaced by the grounding check".

### Examples

**Missing answer when the page has it**

- Q-001 (DSP-003): "Hi! I have a serious nut allergy so I really need to know if there is almond oil in this balm. I saw a long latin name on the list and I cant tell if thats almond or not. Thanks s…"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Product data lists ingredients; almond oil is absent, so answer exists but draft claims it cannot be found.
- Q-002 (DSP-007): "hey is there coconut in the body butter? im trying to avoid coconut for a skin thing so just need a yes or no pls"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Ingredient list shows no coconut; answer is available but draft says information is missing.
- Q-003 (DSP-012): "How often should I use the cleansing oil if my skin is really dry? Like once a day or can I do it more than that"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Usage instructions state morning and night; answer exists but draft claims it cannot be found.

## Hallucinations

Hallucination count: **0** (0% of replies). The judge found no reply that invents an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. The bar for this stage allows none.

## Evidence for the Decision

- Send-ready: 66 of 120 replies (55%). The bar is 60% (72 replies).
- Hallucinations: 0 (0%). The bar allows none.
- The criterion with the most failures is merchant_ready: 54 of 120 replies fail it.
- The largest failure cause is "Missing answer when the page has it": 54 of 54 failures.
- Ungraded replies: 0 (0 judge errors, 0 drafter errors).
- The pipeline recomputed the verdict and overruled the judge's own final_verdict on 0 replies.

## Source Label Cross-Check

The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge or used as ground truth.

| Inbox label | Replies | Passed | Failed |
| --- | --- | --- | --- |
| answerable_from_page = true | 77 | 30 | 47 |
| answerable_from_page = false | 43 | 36 | 7 |

53 of the 120 questions use wording that names a different product type than the product in their `product_id` column.

## Wording Cross-Check

The rubric fails a reply that mentions an internal system, apart from the approved no-answer reply. 1 reply contains one of those words; the judge failed 0 and passed 1.

| Question | Word | Judge verdict |
| --- | --- | --- |
| Q-117 | catalog | PASS |

A reviewer may well edit Q-117 as well, so the send-ready count may be 1 reply too high.

## No-Answer Replies

When the product page does not contain the answer, a reply is send-ready only if it says the information is not in the product details and hands the question to the merchant. The drafter's reply for that case is exactly this, word for word:

> I can't find that information in the product details provided. The merchant will check and get back to you.

A reply that stops at "the product details do not have it" leaves the shopper without an answer and without a next step, so it is not send-ready.

Every reply that says the information is not in the product details also hands the question to the merchant.

## Method

- **What was graded.** The reply the Stage 1 drafter produced for each of the 120 questions in `data/inbox/shopper-questions.csv`, for the product in the question's `product_id` column. The replies were replayed from `evals/stage2/replay/stage1-live-2026-12-05.jsonl` rather than drafted again. That file is the Stage 1 live run of 2026-12-05, drafted on a GitHub runner by the Stage 2 re-run workflow (run 47377664327).
- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question and the draft. It did not see `answerable_from_page` or `expected_answer_note`.
- **Judge.** `nvidia/nemotron-3-ultra-550b-a55b:free` at temperature 0, 6 replies per call, each reply judged against its own product data, with the model's reasoning capped at 1200 tokens per call. The prompt is `scripts/stage2/rubric.ts`.
- **Critical failure rule.** The pipeline does not take the judge's `final_verdict` on trust. `scripts/stage2/judge.ts` recomputes it: a reply passes only when groundedness, accuracy and merchant readiness are all PASS and the hallucination flag is false. A reply that could not be graded is recorded as a FAIL and counted as ungraded.
- **Harness.** promptfoo 0.127.0 runs the 120 cases defined by `promptfooconfig.yaml`; `scripts/stage2/run.ts` turns its results into this report.

## Limitations

- One judge model, one pass, no human calibration. The verdicts are the judge's reading of the rubric; a different judge or a human reviewer would disagree on some borderline replies, above all on whether the page "contains the answer" for a question that is only partly answerable.
- Several replies were judged in one call, because a free judge model allows only 50 requests a day. The judge is told to grade every reply against its own product data and not to compare replies, and a reply the batch answer leaves out is judged on its own. A judge that grades one reply per call may still differ on borderline replies.
- The judge sees one product page. It cannot check a statement about the catalog as a whole beyond the retrieval notes it is given.
- The drafter's grounding check runs before the judge and replaces a draft with the fixed no-answer reply, so those replies are graded as that reply, not as what the model first wrote.

## Reproduce

```bash
npm install
STAGE2_DRAFTS_FILE=evals/stage2/replay/stage1-live-2026-12-05.jsonl \
JUDGE_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free \
STAGE2_JUDGE_BATCH_SIZE=6 \
STAGE2_JUDGE_REASONING_TOKENS=1200 \
npm run eval:stage2          # replay the replies in that file, judge them, write this report
npm run eval:stage2:report   # rebuild this report from the last promptfoo results
```
