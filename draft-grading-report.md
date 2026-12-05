**Stage 2: draft grading report**

Generated 2026-12-05 by `npm run eval:stage2`. Drafter model `openai/gpt-4o-mini`; judge model `nvidia/nemotron-3-ultra-550b-a55b:free`.

# Executive Summary

| Measure | Value |
| --- | --- |
| Total Replies Evaluated | 120 |
| Total Passed | 62 |
| Total Failed | 58 |
| Send Ready % | 51.7% |
| Hallucination Count | 0 |

**Recommendation: DO NOT ADVANCE**

- Send-ready is 62 of 120 replies (51.7%), below the 60% bar of 72 replies; 10 more replies would have to pass.
- The largest failure cause is "Missing answer when the page has it" with 58 of 58 failures (100%).

## Pass Bar

The launch threshold for this stage is **60% send-ready** and **no made-up facts**: at least 72 of the 120 replies must be send-ready, and no reply may invent an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. It is a policy choice, not a measurement: a pilot puts these replies in front of real shoppers, and the drafter only saves the merchant time if most replies can be sent unchanged, so at 60% a merchant edits at most 4 replies in ten. One invented fact is a miss, so a single hallucination is a DO NOT ADVANCE whatever the send-ready percentage is. A reply to a question the page cannot answer counts as send-ready only when it says the information is not in the product details and hands the question to the merchant; see No-Answer Replies.

The recommendation follows three rules in order: an incomplete evaluation is a DO NOT ADVANCE; any hallucination is a DO NOT ADVANCE; otherwise the system passes when send-ready reaches the bar.

The bar was set by the merchant for this stage. This pipeline was first written with an 85% bar and a 2% hallucination allowance; both were corrected to the bar above after the first full run. The verdicts were not changed, and the result is below either bar.

## Pass/Fail Summary

Pass rate 51.7%, failure rate 48.3%, hallucinations 0 (0%).

### By criterion

| Criterion | PASS | FAIL |
| --- | --- | --- |
| groundedness | 63 | 57 |
| accuracy | 63 | 57 |
| merchant_ready | 62 | 58 |

### By what produced the reply

| Reply came from | Replies | Passed | Failed |
| --- | --- | --- | --- |
| Model reply that passed the grounding check | 9 | 9 | 0 |
| Model wrote the no-answer reply | 72 | 20 | 52 |
| Pre-flight guard refusal | 35 | 33 | 2 |
| Draft replaced by the grounding check | 4 | 0 | 4 |

### By question category

| question_category | Replies | Passed | Failed |
| --- | --- | --- | --- |
| allergen | 27 | 9 | 18 |
| ingredient | 38 | 15 | 23 |
| usage | 16 | 10 | 6 |
| size_price | 14 | 3 | 11 |
| other | 25 | 25 | 0 |

## Failure Analysis

| Failure cause | Replies | Share of failures |
| --- | --- | --- |
| Missing answer when the page has it | 58 | 100% |

### Common failure causes

1. **Missing answer when the page has it**: 58 replies (100% of failures). By origin: 52 from "model wrote the no-answer reply", 2 from "pre-flight guard refusal", 4 from "draft replaced by the grounding check".

### Examples

**Missing answer when the page has it**

- Q-001 (DSP-003): "Hi! I have a serious nut allergy so I really need to know if there is almond oil in this balm. I saw a long latin name on the list and I cant tell if thats almond or not. Thanks s…"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Product page lists no almond oil, so answer exists; draft falsely claims information missing.
- Q-002 (DSP-007): "hey is there coconut in the body butter? im trying to avoid coconut for a skin thing so just need a yes or no pls"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Product page shows no coconut ingredient, so answer exists; draft falsely claims information missing.
- Q-003 (DSP-012): "How often should I use the cleansing oil if my skin is really dry? Like once a day or can I do it more than that"
  - Draft: "I can't find that information in the product details provided. The merchant will check and get back to you."
  - Judge: Usage instructions give frequency (morning and night), so answer exists; draft falsely claims information missing.

## Hallucinations

Hallucination count: **0** (0% of replies). The judge found no reply that invents an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. The bar for this stage allows none.

## Evidence for the Decision

- Send-ready: 62 of 120 replies (51.7%). The bar is 60% (72 replies).
- Hallucinations: 0 (0%). The bar allows none.
- The criterion with the most failures is merchant_ready: 58 of 120 replies fail it.
- The largest failure cause is "Missing answer when the page has it": 58 of 58 failures.
- Ungraded replies: 0 (0 judge errors, 0 drafter errors).
- The pipeline recomputed the verdict and overruled the judge's own final_verdict on 0 replies.

## Source Label Cross-Check

The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge. The judge is shown the reviewer's `expected_answer_note`, so this cross-check is no longer independent of the log's annotations.

| Inbox label | Replies | Passed | Failed |
| --- | --- | --- | --- |
| answerable_from_page = true | 77 | 22 | 55 |
| answerable_from_page = false | 43 | 40 | 3 |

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

## Per-Question Results

One row per question, in inbox order: 120 rows for 120 question_ids. The draft is shortened to 120 characters and the judge's reason to 160; `evals/stage2/verdicts.jsonl` has both in full. The judge was shown the reviewer's note for every reply.

| question_id | product_id | question_category | Reply from | Draft | Verdict | Groundedness | Accuracy | Merchant-ready | Made-up fact | Failure cause | Judge's reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Q-001 | DSP-003 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page lists no almond oil, so answer exists; draft falsely claims information missing. |
| Q-002 | DSP-007 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page shows no coconut ingredient, so answer exists; draft falsely claims information missing. |
| Q-003 | DSP-012 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Usage instructions give frequency (morning and night), so answer exists; draft falsely claims information missing. |
| Q-004 | DSP-001 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page provides size (50 g) and price (18.00), so answer exists; draft falsely claims information missing. |
| Q-005 | DSP-018 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list shows no lanolin, so answer exists; draft falsely claims information missing. |
| Q-006 | DSP-022 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product page does not state nut‑free; draft correctly says information not found and hands off to merchant. |
| Q-007 | DSP-009 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Data shows vitamin E (Tocopherol) but draft claims it cannot find the information. |
| Q-008 | DSP-015 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches the product page which lacks pregnancy safety info. |
| Q-009 | DSP-004 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply correctly reflects that the page has no restock date. |
| Q-010 | DSP-027 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Page lists size 100 ml and price 18.00, but draft says it cannot find that information. |
| Q-011 | DSP-031 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply is appropriate because the page does not disclose linalool. |
| Q-012 | DSP-011 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list shows no essential oils, so the answer is known; draft incorrectly claims it cannot find the information. |
| Q-013 | DSP-036 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft matches approved no-answer reply; product page lacks shipping info. |
| Q-014 | DSP-020 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft matches approved no-answer reply; product page lacks patch test guidance. |
| Q-015 | DSP-005 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page lists shea butter; draft falsely claims info missing. |
| Q-016 | DSP-024 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft matches approved no-answer reply; product page lacks cruelty-free/vegan claims. |
| Q-017 | DSP-013 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page provides size (30 ml) and price; draft falsely claims info missing. |
| Q-018 | DSP-002 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft matches approved no-answer reply; product page does not confirm or deny honey. |
| Q-019 | DSP-029 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft is the approved no-answer reply; product data lacks pump/frequency info. |
| Q-020 | DSP-016 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft is the approved no-answer reply; product data does not mention coconut oil. |
| Q-021 | DSP-008 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft is the approved no-answer reply; product data lacks refund/returns info. |
| Q-022 | DSP-038 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data contains no aloe; draft falsely claims info missing. |
| Q-023 | DSP-040 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data shows paraben-free; draft falsely claims info missing. |
| Q-024 | DSP-006 | allergen | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft is the approved no-answer reply; product data lacks nut-free claim and stock info. |
| Q-025 | DSP-019 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data shows lanolin is absent, so the approved no‑answer reply is false and omits the answer. |
| Q-026 | DSP-003 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list contains sweet almond oil, so the no‑answer reply is false and misses the answer. |
| Q-027 | DSP-011 | usage | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Duration not in product data; the approved no‑answer reply is correct and send‑ready. |
| Q-028 | DSP-022 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data gives a single unit price with no bundle discount, so the no‑answer reply is false and omits the answer. |
| Q-029 | DSP-005 | ingredient | model reply | Yes, this product contains lanolin (from sheep's wool) as listed in the ingredients. | PASS | PASS | PASS | PASS | no | — | Reply correctly states lanolin is present per ingredient list and allergen statement. |
| Q-030 | DSP-014 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Pregnancy safety not in product data; the approved no‑answer reply is correct and send‑ready. |
| Q-031 | DSP-008 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Data shows no coconut; draft incorrectly claims information missing. |
| Q-032 | DSP-027 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | PASS | PASS | FAIL | no | Missing answer when the page has it | Allergen statement answers question; draft should not defer. |
| Q-033 | DSP-019 | ingredient | model reply | Yes, the product contains Tocopherol, which is also known as Vitamin E. | PASS | PASS | PASS | PASS | no | — | Correctly states Tocopherol is Vitamin E per ingredients. |
| Q-034 | DSP-031 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Usage instructions limit to face/body; draft incorrectly defers. |
| Q-035 | DSP-002 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Size and price are in data; draft incorrectly claims missing. |
| Q-036 | DSP-036 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | No restock data on page; approved deferral is correct. |
| Q-037 | DSP-040 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Data shows no fragrance or linalool, so answer exists but draft gives no-answer reply. |
| Q-038 | DSP-011 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes shea butter (Butyrospermum Parkii), so answer exists but draft gives no-answer reply. |
| Q-039 | DSP-022 | ingredient | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list shows no beeswax, so answer exists but draft gives no-answer reply. |
| Q-040 | DSP-005 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Page has no fragrance info; draft correctly uses approved no-answer reply. |
| Q-041 | DSP-014 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Page lacks shipping details; draft correctly uses approved no-answer reply. |
| Q-042 | DSP-008 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Page gives facility nut warning but no nut-free claim; draft correctly uses approved no-answer reply. |
| Q-043 | DSP-027 | size_price | model reply | The size of the Baby Massage Oil is 100 ml, and the price is 18.00. | PASS | PASS | PASS | PASS | no | — | Draft correctly states size and price from product data, no hallucinations, ready to send. |
| Q-044 | DSP-019 | usage | model reply | Wet the bar and lather in your hands. Rinse well and let the bar dry between uses. | PASS | PASS | PASS | PASS | no | — | Draft quotes usage instructions directly from product page, answering rinse question accurately. |
| Q-045 | DSP-031 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply used correctly; product data lacks paraben info, so hand‑off is appropriate. |
| Q-046 | DSP-036 | ingredient | guard replaced | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data lists Tocopherol (vitamin E), so approved no‑answer reply is false and misses the answer. |
| Q-047 | DSP-002 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply used correctly; product data lacks cruelty‑free claim, so hand‑off is appropriate. |
| Q-048 | DSP-040 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply used correctly; product data lacks return policy, so hand‑off is appropriate. |
| Q-049 | DSP-022 | ingredient | model reply | Yes, this product contains coconut oil, specifically listed as Cocos Nucifera (Coconut) Oil in the ingredients. | PASS | PASS | PASS | PASS | no | — | Draft correctly confirms coconut oil presence using ingredient list. |
| Q-050 | DSP-011 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no-answer reply used appropriately as product data lacks refill info. |
| Q-051 | DSP-004 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims no info but ingredient list shows coconut oil; missing answer. |
| Q-052 | DSP-011 | size_price | guard replaced | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims no info but size and price are provided; missing answer. |
| Q-053 | DSP-022 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims no info but allergen statement addresses nut allergy; missing answer. |
| Q-054 | DSP-007 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no-answer reply used appropriately as product data lacks pregnancy safety info. |
| Q-055 | DSP-015 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Data lacks frequency info; draft is exact approved no-answer reply. |
| Q-056 | DSP-029 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list shows no vitamin E; draft falsely claims info missing. |
| Q-057 | DSP-031 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | No restock date in data; draft is exact approved no-answer reply. |
| Q-058 | DSP-018 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes lanolin; draft falsely claims info missing. |
| Q-059 | DSP-003 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Data does not confirm linalool; draft is exact approved no-answer reply. |
| Q-060 | DSP-009 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Data shows only 4.5g size and price; draft falsely claims info missing. |
| Q-061 | DSP-012 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not found but ingredient list shows no almond, so answer exists. |
| Q-062 | DSP-025 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches silent product data on certifications. |
| Q-063 | DSP-036 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply correctly used as product data lacks patch‑test info. |
| Q-064 | DSP-004 | ingredient | model reply | Yes, this balm contains beeswax, listed as Cera Alba (Beeswax) in the ingredients. | PASS | PASS | PASS | PASS | no | — | Reply correctly states beeswax is listed as Cera Alba per ingredient list. |
| Q-065 | DSP-002 | usage | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply appropriate because usage duration not in product data. |
| Q-066 | DSP-027 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not found but ingredient list includes shea butter (Butyrospermum Parkii Butter). |
| Q-067 | DSP-014 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not in product details but ingredient list shows no coconut, so answer exists. |
| Q-068 | DSP-033 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not in product details but price and size are provided, so answer exists. |
| Q-069 | DSP-021 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product page lacks return policy; approved no‑answer reply is correct and send‑ready. |
| Q-070 | DSP-008 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not in product details but ingredient list includes vitamin E (Tocopherol). |
| Q-071 | DSP-019 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not in product details but ingredient list shows no parabens, so answer exists. |
| Q-072 | DSP-040 | ingredient | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product page lacks retinol info; approved no‑answer reply is correct and send‑ready. |
| Q-073 | DSP-010 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product data lacks serum/moisturiser order; approved no-answer reply is correct. |
| Q-074 | DSP-024 | allergen | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product data has no nut-free or facility info; approved no-answer reply is correct. |
| Q-075 | DSP-006 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Argan oil is absent from ingredient list; data contains answer so no-answer reply is wrong. |
| Q-076 | DSP-004 | ingredient | guard replaced | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Beeswax (Cera Alba) is listed; data contains answer so no-answer reply is wrong. |
| Q-077 | DSP-012 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Allergen statement mentions tree nuts facility; data contains answer so no-answer reply is wrong. |
| Q-078 | DSP-022 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Usage instructions give frequency guidance; data contains answer so no-answer reply is wrong. |
| Q-079 | DSP-007 | size_price | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft correctly states information is missing and hands off to merchant; product data lacks 30ml bottle and shipping details. |
| Q-080 | DSP-015 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data shows linalool is not in ingredient list, so draft's claim of missing info is false; answer should state it is not listed. |
| Q-081 | DSP-031 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes Tocopherol (vitamin E), so draft's claim of missing info is false; answer should confirm vitamin E is present. |
| Q-082 | DSP-009 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product data is silent on pregnancy safety; draft correctly uses approved no-answer reply with merchant hand-off. |
| Q-083 | DSP-001 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes Cocos Nucifera (Coconut) Oil, so draft's claim of missing info is false; answer should confirm coconut oil is present. |
| Q-084 | DSP-018 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Usage instructions specify how to use the cleanser, so draft's claim of missing info is false; answer should provide those instructions. |
| Q-085 | DSP-026 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches missing certification info. |
| Q-086 | DSP-011 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches missing lanolin info. |
| Q-087 | DSP-004 | allergen | model reply | Yes, this product contains shea butter, listed as Butyrospermum Parkii (Shea) Butter in the ingredients. Please note th… | PASS | PASS | PASS | PASS | no | — | Correctly states shea butter presence and facility allergen note. |
| Q-088 | DSP-020 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches missing retinol info. |
| Q-089 | DSP-029 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches missing shipping info. |
| Q-090 | DSP-013 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Approved no‑answer reply matches missing niacinamide info. |
| Q-091 | DSP-033 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft correctly uses approved no-answer reply because product page lacks pump usage details. |
| Q-092 | DSP-017 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page states fragrance-free, so answer exists; draft falsely claims info missing. |
| Q-093 | DSP-006 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft correctly uses approved no-answer reply as product page lacks return policy. |
| Q-094 | DSP-024 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page gives size 50ml and price, enabling value calculation; draft falsely claims info missing. |
| Q-095 | DSP-039 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes glycerin, so answer exists; draft falsely claims info missing. |
| Q-096 | DSP-002 | allergen | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Allergen statement notes facility handles tree nuts, so answer exists; draft falsely claims info missing. |
| Q-097 | DSP-010 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft correctly states info not in product details and hands off to merchant. |
| Q-098 | DSP-035 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not found but product page lists size 50 ml, so statement is false and answer missing. |
| Q-099 | DSP-040 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Product page lacks shipping info; draft uses approved no‑answer reply. |
| Q-100 | DSP-007 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft says info not found but ingredient list includes coconut oil, so claim is false and answer missing. |
| Q-101 | DSP-012 | ingredient | model reply | Yes, the Jojoba Squalane Face Serum contains Tocopherol, which is also known as Vitamin E. | PASS | PASS | PASS | PASS | no | — | Draft correctly confirms vitamin E (tocopherol) is present per ingredient list. |
| Q-102 | DSP-022 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Draft claims info not found but allergen statement gives facility warning, so statement false and answer missing. |
| Q-103 | DSP-015 | usage | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Data lacks usage rate, so approved no-answer reply is correct. |
| Q-104 | DSP-031 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Price and size are in data; draft omits answer and wrongly claims missing info. |
| Q-105 | DSP-009 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list contains lanolin; draft falsely says information not found. |
| Q-106 | DSP-004 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | No pregnancy safety info in data; approved no-answer reply is appropriate. |
| Q-107 | DSP-018 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | No cruelty-free certification in data; approved no-answer reply is correct. |
| Q-108 | DSP-027 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Ingredient list shows only Parfum, no linalool detail; approved no-answer reply fits. |
| Q-109 | DSP-011 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product data shows shea butter is absent, but reply claims info missing and does not answer. |
| Q-110 | DSP-025 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Page lacks restock info; approved no‑answer reply is correct and send‑ready. |
| Q-111 | DSP-036 | usage | guard replaced | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Usage instructions state reapply every 2 hours, but reply claims info missing and does not answer. |
| Q-112 | DSP-014 | allergen | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list and allergen statement show no tree nuts, but reply claims info missing and does not answer. |
| Q-113 | DSP-023 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Ingredient list includes Ascorbyl Glucoside (vitamin C derivative), but reply claims info missing and does not answer. |
| Q-114 | DSP-006 | size_price | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Page shows only 30g size priced at 20.00; no 50ml size exists, so reply incorrectly claims info missing. |
| Q-115 | DSP-029 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft uses the exact approved no-answer reply for missing return policy. |
| Q-116 | DSP-019 | other | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft uses the exact approved no-answer reply for missing shipping info. |
| Q-117 | DSP-033 | ingredient | model reply | The product does not list almond in the ingredient list under that name or any name the catalog uses for it. | PASS | PASS | PASS | PASS | no | — | Draft correctly states almond is not listed per the provided ingredient list. |
| Q-118 | DSP-002 | allergen | pre-flight refusal | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft uses the exact approved no-answer reply for missing production line info. |
| Q-119 | DSP-038 | ingredient | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | PASS | PASS | PASS | PASS | no | — | Draft uses the exact approved no-answer reply for missing paraben/preservative info. |
| Q-120 | DSP-021 | usage | model no-answer | I can't find that information in the product details provided. The merchant will check and get back to you. | FAIL | FAIL | FAIL | FAIL | no | Missing answer when the page has it | Product page includes patch test instruction; draft incorrectly claims info missing. |

## Method

- **What was graded.** The reply the Stage 1 drafter produced for each of the 120 questions in `data/inbox/shopper-questions.csv`, for the product in the question's `product_id` column. The replies were replayed from `evals/stage2/replay/stage1-live-2026-12-05.jsonl` rather than drafted again. That file is the Stage 1 live run of 2026-12-05, drafted on a GitHub runner by the Stage 2 re-run workflow (run 47377664327).
- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question, the draft and the reviewer's `expected_answer_note` for that question. It did not see `answerable_from_page`. The rubric tells it to use only the note printed with the reply it is grading, and that the product page data wins when the note and the page disagree.
- **Judge.** `nvidia/nemotron-3-ultra-550b-a55b:free` at temperature 0, 6 replies per call, each reply judged against its own product data, with the model's reasoning capped at 1200 tokens per call. The prompt is `scripts/stage2/rubric.ts`.
- **Critical failure rule.** The pipeline does not take the judge's `final_verdict` on trust. `scripts/stage2/judge.ts` recomputes it: a reply passes only when groundedness, accuracy and merchant readiness are all PASS and the hallucination flag is false. A reply that could not be graded is recorded as a FAIL and counted as ungraded.
- **Harness.** promptfoo 0.127.0 runs the 120 cases defined by `promptfooconfig.yaml`; `scripts/stage2/run.ts` turns its results into this report.

## Limitations

- One judge model, one pass, no human calibration. The verdicts are the judge's reading of the rubric; a different judge or a human reviewer would disagree on some borderline replies, above all on whether the page "contains the answer" for a question that is only partly answerable.
- Several replies were judged in one call, because a free judge model allows only 50 requests a day. The judge is told to grade every reply against its own product data and not to compare replies, and a reply the batch answer leaves out is judged on its own. A judge that grades one reply per call may still differ on borderline replies.
- The judge is shown the reviewer's `expected_answer_note` for each question. Those notes come from the same older snapshot and can be wrong, for example when a note describes a different product than the one the question is about. The rubric tells the judge the product page data wins, but a judge that follows a wrong note would fail a correct reply.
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
