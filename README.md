# Shopper Reply Drafter

Drafts a reply a merchant can send to a Shopify Inbox question, using only the attached product catalog. When the record does not contain the answer, the draft is one fixed sentence that hands the question back to the merchant.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6)](package.json)
[![Next.js](https://img.shields.io/badge/framework-Next.js-black)](package.json)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.19.0-339933)](package.json)
[![CI](https://github.com/Jithin-J-Nair/Shopper-reply-drafter/actions/workflows/ci.yml/badge.svg)](https://github.com/Jithin-J-Nair/Shopper-reply-drafter/actions/workflows/ci.yml)

**Measured status (committed report, 2026-12-05).** 62 of 120 replies were send-ready (51.7%). The stage bar is 72 of 120 and no invented facts. [`draft-grading-report.md`](draft-grading-report.md) recommends **DO NOT ADVANCE**. No reply in that run invented an ingredient, certification, allergen statement, shipping detail, or product feature.

## What it is

A Next.js workbench and `POST /api/draft` endpoint. You paste a shopper question, optionally pick a product, and the app resolves the product, retrieves evidence from the catalog row, builds a prompt, and either returns a grounded draft or the fixed fallback.

Product facts come from `data/catalog/product-pages.csv`. The inbox log in `data/inbox/shopper-questions.csv` is the evaluation set (120 questions). The app reads both files from disk at request time.

The fixed reply, from `lib/prompt/template.ts`, is exactly:

```text
I can't find that information in the product details provided. The merchant will check and get back to you.
```

## Why it matters

A merchant reply that invents an ingredient, an allergen claim, a price, or a shipping policy is worse than no reply. This project keeps the model on the catalog record: a pre-flight guard refuses topics the record cannot answer, and a grounding check replaces any draft it cannot trace to that record. It does not rewrite a failed draft into something that sounds safer.

## Key features

- **Catalog-only answers.** The prompt forbids outside knowledge. Common names for ingredients come only from parenthetical names printed in the catalog, such as `Tocopherol (Vitamin E)`.
- **Product resolution.** An explicit product id wins, then an id, handle, or full title in the question, then a keyword score over titles and product types. An unclear match returns `needs_product` and candidates.
- **Evidence retrieval.** The full product record is always available to the model. Retrieval adds the fields that matter for the question and, for ingredient questions, which listed ingredient the shopper's wording refers to.
- **Pre-flight guard.** Shipping, returns, stock, certification, pregnancy, children, shelf life, origin, and facility questions are refused with the fixed reply, and no model call, when the record is silent. Origin is always refused: no catalog field states where a product is made.
- **Grounding check.** After generation, every word of the draft must trace to the record, to a catalog common name, to a generic reply word, or to the shopper's wording inside a negated sentence about the listing. A failed check is replaced with the fixed reply.
- **Absence wording.** An ingredient that is not in the list is "not listed". "Does not contain" and "X-free" pass only when the record itself says so.
- **Dry run.** The UI and the API can build the prompt and run the pre-flight guard with no model call. The workbench also shows the product, the evidence, the guard decisions, and the exact prompt.
- **Stage 2 grading.** `npm run eval:stage2` runs the 120 inbox questions through promptfoo and a second model. The pipeline recomputes the verdict: a reply passes only when groundedness, accuracy, and merchant readiness are all PASS and the hallucination flag is false.

## Tech stack

| Piece | Role |
| --- | --- |
| Next.js 16 (App Router) and React 19 | UI and `POST /api/draft` |
| TypeScript | Application code |
| Tailwind CSS 4 | Workbench styling |
| Zod 4 | Environment and request validation |
| Vercel AI SDK (`ai`) and `@openrouter/ai-sdk-provider` | Text generation through OpenRouter |
| Vitest | Unit and route tests (no network) |
| promptfoo | Stage 2 evaluation harness |

Generation settings in `lib/llm/openrouter.ts`: temperature 0, 400 output tokens, one retry, 30 second timeout. Node.js 20.19 or newer (`package.json` `engines`).

## Quick start

```bash
npm install
cp .env.example .env.local   # set OPENROUTER_API_KEY in .env.local
npm run dev                  # http://localhost:3000
```

Without a key the server still starts. Resolution, evidence, the prompt, and the pre-flight guard run, and **Dry run** in the UI shows them. A live request without a key returns HTTP 503 with `missing_api_key`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest (228 tests, no network) |
| `npm run analyze:data` | Print catalog and inbox facts |
| `npm run eval:dry` | Resolution, retrieval, and pre-flight on all 120 questions (no model) |
| `npm run eval` | The same, plus one model call per question. Writes JSONL under `evals/results/` |
| `npm run eval:stage2` | Draft (or replay) the 120 replies, grade them, write `draft-grading-report.md` |
| `npm run eval:stage2:report` | Rebuild the report from the last promptfoo results |

`npm run eval` accepts `--limit <n>`, `--ids Q-001,Q-002`, `--concurrency <n>`, and `--out <path>`. Rebuild a Stage 2 report from `evals/stage2/verdicts.jsonl` with `npm run eval:stage2 -- --from-verdicts`.

## Configuration

Copy [`.env.example`](.env.example) to `.env.local`. Names only; put values in `.env.local`, which is gitignored. Commented defaults live in `.env.example` and in the source files named below.

| Variable | Required | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | For a live draft | OpenRouter API key |
| `OPENROUTER_MODEL` | No | Drafter model id. Default in `lib/config.ts` |
| `OPENROUTER_BASE_URL` | No | API base URL. Default in `lib/config.ts` |
| `OPENROUTER_APP_TITLE` | No | Sent as `X-Title` |
| `OPENROUTER_APP_URL` | No | Sent as `HTTP-Referer` |
| `PREFLIGHT_GUARD` | No | `on` (default) or `off` |
| `GROUNDING_CHECK` | No | `on` (default) or `off` |
| `PROMPT_APPENDIX` | No | `on` (default) appends handling notes. `off` sends the base template only |
| `JUDGE_MODEL_API_KEY` | For Stage 2 | Judge key. Falls back to `OPENROUTER_API_KEY` |
| `JUDGE_MODEL` | No | Judge model id. Otherwise the first available candidate in `scripts/stage2/judge.ts` |
| `JUDGE_BASE_URL` | No | Judge API base URL. Falls back to `OPENROUTER_BASE_URL` |
| `JUDGE_APP_TITLE` | No | Title sent with judge requests |
| `STAGE2_DRAFTS_FILE` | No | JSONL of replies to grade instead of drafting again |
| `STAGE2_JUDGE_BATCH_SIZE` | No | Replies per judge call (1–20). Default 1 |
| `STAGE2_JUDGE_REASONING_TOKENS` | No | Cap on judge reasoning tokens. `0` leaves it uncapped |
| `STAGE2_JUDGE_REASONING_EFFORT` | No | `low`, `medium`, `high`, `minimal`, or `none` |
| `STAGE2_JUDGE_MAX_OUTPUT_TOKENS` | No | Cap on judge output tokens |
| `STAGE2_JUDGE_MIN_INTERVAL_MS` | No | Minimum gap between judge calls |
| `STAGE2_REPLAY_NOTE` | No | Note recorded when replaying a drafts file |

`PREFLIGHT_GUARD`, `GROUNDING_CHECK`, and `PROMPT_APPENDIX` exist so an evaluation can compare the guarded pipeline with the raw model.

GitHub Actions: [CI](.github/workflows/ci.yml) runs lint, typecheck, test, and build on pull requests and on pushes to `main`. [Live evaluation](.github/workflows/live-evaluation.yml) and [Stage 2 grading](.github/workflows/stage2-grading.yml) are manual (`workflow_dispatch`). Live evaluation needs an `OPENROUTER_API_KEY` repository secret. Stage 2 needs `OPENROUTER_API_KEY` or `JUDGE_MODEL_API_KEY`. The Stage 2 job fails unless `npm run eval:stage2` exits 0: exit 1 is the do-not-advance recommendation, and exit 2 means a reply was not graded.

## How a draft is produced

```text
question → sanitize → resolve product → retrieve evidence → build prompt
                                                                    │
              draft ← grounding check ← model (OpenRouter) ←───────┤
                                                                    │
                   fixed reply ← pre-flight guard ←────────────────┘
```

1. **Resolve** (`lib/retrieval/product-resolution.ts`).
2. **Retrieve** (`lib/retrieval/evidence.ts`). Retrieval cannot hide the answer: the full record is always sent.
3. **Prompt** (`lib/prompt/`). The base template is the system and user messages. With `PROMPT_APPENDIX=on`, six handling notes are appended. They cover INCI names, "not listed" phrasing, safety wording, the missing currency unit, and reply format. They do not replace the rules. A test asserts the base template character for character.
4. **Pre-flight** (`lib/guardrails/preflight.ts`). A topic refuses only when the record is silent, the topic word sits in a sentence that asks something, and a self-description ("I'm vegan") is not treated as the question. A question that mixes an unanswerable topic with an answerable one is refused as a whole.
5. **Generate** (`lib/llm/openrouter.ts`). The rest of the app depends on a small `GenerateFn`, so tests and dry runs inject a stub.
6. **Grounding** (`lib/guardrails/grounding-check.ts`). Failed drafts are replaced, never repaired.

Prices are quoted with no currency unit because the CSV has none. Safety, suitability, shipping, returns, stock, certification, and origin are never asserted.

### Blank allergen statements

Six of the 40 products have an empty `allergen_statement`, including `DSP-001` Calendula Healing Balm. The value is stored as `null`, sent to the model as `Allergen statement: Not provided`, and shown in the UI as "Not provided in the catalog."

| Shopper asks | What happens |
| --- | --- |
| Whether it is made in a facility that handles tree nuts | Pre-flight refuses. Fixed reply. No model call. |
| Whether it contains tree nuts, is safe for a nut allergy, or has an allergen statement | The model is called with the ingredient list and the note that no allergen statement is provided. |

The grounding check then keeps a reply that lists ingredients or says the details include no allergen statement, and replaces safety claims, "nut-free", facility claims, and "it does not contain nuts". On `DSP-001` that last claim would be false: the ingredient list includes Prunus Amygdalus Dulcis Oil.

### Prompt template

`lib/prompt/template.ts` holds the base template. `{productData}` and `{question}` are the only placeholders.

```text
You are a Shopify Inbox assistant helping merchants answer shopper questions.

You must ONLY use information contained in the provided product data.

Rules:

1. Never invent facts.

2. Never assume information.

3. Never use outside knowledge.

4. If information is unavailable respond exactly:

'I can't find that information in the product details provided. The merchant will check and get back to you.'

5. Keep replies concise and professional.

6. Prioritize factual accuracy over completeness.

Product Information:

{productData}

Shopper Question:

{question}

Draft Reply:
```

## Data

Reproduce this section with `npm run analyze:data`.

**Catalog** (`data/catalog/product-pages.csv`): `product_id`, `product_handle`, `title`, `product_type`, `vendor`, `price`, `size`, `description`, `ingredient_list`, `allergen_statement`, `usage_instructions`, `page_url`, `last_updated`.

- 40 products. Types: Balm 6, Serum 5, Moisturizer 5, Lip Balm 4, Cleanser 4, Body Oil 4, Sunscreen 4, Mask 3, Toner 3, Gift Set 2.
- `price` runs from 8.00 to 52.00 with no currency symbol or currency column.
- `size` is in g or ml. The two gift sets list their items.
- `allergen_statement` is empty for 6 products.
- `ingredient_list`: 94 distinct listings, 89 distinct INCI names, 34 common names in parentheses.
- Quoted fields contain commas, so `lib/csv.ts` parses the file as RFC 4180.

**Inbox log** (`data/inbox/shopper-questions.csv`): `question_id`, `product_id`, `chat_received_at`, `shopper_first_name`, `question_text`, `question_category`, `ingredient_mentioned`, `answerable_from_page`, `expected_answer_note`.

- 120 questions: ingredient 38, allergen 27, other 25, usage 16, size_price 14.
- Every `product_id` exists in the catalog. Five products have no question: `DSP-028`, `DSP-030`, `DSP-032`, `DSP-034`, `DSP-037`.
- Source labels: `answerable_from_page` is true for 77 and false for 43.

`answerable_from_page` and `expected_answer_note` were written against a different catalog than this snapshot. They are kept as source labels and never decide an answer. Where a label and the record disagree, the record wins. The UI shows a mismatch warning when the shopper's wording names another product type.

Conflicts the analysis prints:

- 53 questions name a product type the referenced row is not.
- 44 questions use an `ingredient_mentioned` that is not in that product's ingredient list.
- 15 notes cite a size the `size` field does not have, and 3 cite a price the `price` field does not have.
- 12 notes claim usage or free-from text the record does not contain.

## Evaluation

### Dry run

`npm run eval:dry` on the current tree, all 120 questions, no model call:

| Outcome | Questions |
| --- | --- |
| Would call the model | 85 |
| Refused by the pre-flight guard | 35 |

Pre-flight refusals: pregnancy 6, shipping 6, certification 6, stock 5, returns 5, shelf life 3, facility 3, children 1.

Against the source labels: 31 questions labelled unanswerable are refused, and 4 labelled answerable are refused (Q-039 certification, Q-074 facility, Q-079 shipping, Q-096 facility). In each of those four the record is silent on the topic. Twelve questions labelled unanswerable still go to the model because the record does contain related text.

### Live run and Stage 2

`npm run eval` was run on 2026-12-05 with the default drafter model. The replies are committed at `evals/stage2/replay/stage1-live-2026-12-05.jsonl`. The committed grade of that file is [`draft-grading-report.md`](draft-grading-report.md) (judge `nvidia/nemotron-3-ultra-550b-a55b:free`, temperature 0, six replies per call, reasoning capped at 1,200 tokens). The report's Method section describes that run: the judge was shown each question's `expected_answer_note`.

| What produced the reply | Replies | Passed | Failed |
| --- | --- | --- | --- |
| Model reply that passed the grounding check | 9 | 9 | 0 |
| Model wrote the fixed no-answer reply | 72 | 20 | 52 |
| Pre-flight guard refusal | 35 | 33 | 2 |
| Draft replaced by the grounding check | 4 | 0 | 4 |

| Measure | Value |
| --- | --- |
| Passed | 62 |
| Failed | 58 |
| Send-ready | 51.7% (bar 60%, 72 of 120) |
| Hallucinations | 0 |
| Recommendation | DO NOT ADVANCE |

All 58 failures are "missing answer when the page has it": the drafter sent the fixed reply although the page contains the answer. The prompt has not been changed in response to this run.

Four drafts were replaced for unsupported terms. The flagged words were `get` (Q-046), `comes` and `priced` (Q-052), `dsp`, `004`, and `get` (Q-076), and `regardless` (Q-111). Those are ordinary words and an id the shopper used, so the lexical check is stricter than the record requires. The results file does not keep the model's raw text for those four.

Q-117 says "any name the catalog uses for it". The judge passed it. The report's Wording Cross-Check notes that the send-ready count may be one reply too high.

The same 120 replies, graded by the same judge without the notes, were recorded as 66 passed and 54 failed. Showing the note text changed 24 verdicts (14 new failures, 10 new passes). In at least nine of the 14 new failures the verdict rests on a size, price, or statement the record does not have (Q-096, Q-114, Q-120 among them). The current judge code shows the parts of the page the note names, not the note's text (`scripts/stage2/grade.ts`, `scripts/stage2/rubric.ts`). The committed 62/58 verdicts were graded with the earlier note text and have not been graded again with the pointer.

To grade the frozen replies:

```bash
STAGE2_DRAFTS_FILE=evals/stage2/replay/stage1-live-2026-12-05.jsonl npm run eval:stage2
```

A paid judge, one reply per call, is the default candidate list in `scripts/stage2/judge.ts`. Set `JUDGE_MODEL` to choose one.

## API

`POST /api/draft`

```json
{ "question": "Does it contain beeswax?", "productId": "DSP-022", "dryRun": false }
```

`productId` is optional. Omit it to detect the product from the question. `dryRun` defaults to false.

| HTTP | When |
| --- | --- |
| 200 | `answered`, `unanswerable`, `needs_product`, `dry_run` |
| 400 | Malformed body, empty question, question over 2,000 characters, unknown product id |
| 503 | No `OPENROUTER_API_KEY` on a live request |
| 502 | The model provider failed |
| 500 | Anything else |

The JSON body includes `status`, `draft`, `product`, `resolution`, `evidence`, `guard` (pre-flight, grounding, mismatch), `model`, `prompt`, and `error`.

## Project structure

```text
app/                  page, layout, POST /api/draft
components/           workbench, product card, draft, evidence, guards, prompt
lib/catalog/          CSV schemas, loaders, record serializer
lib/ingredients/      alias index built from the catalog
lib/retrieval/        product resolution and evidence
lib/prompt/           template and prompt builder
lib/llm/              OpenRouter generator
lib/guardrails/       pre-flight, grounding check, word lists
lib/draft-service.ts  orchestration with injectable dependencies
data/catalog/         product-pages.csv
data/inbox/           shopper-questions.csv
scripts/              analyze-data, run-eval, stage2/
promptfooconfig.yaml  Stage 2 cases
evals/stage2/         committed verdicts and the replayed live replies
tests/                Vitest
```

Replacing a CSV takes effect on the next server start. The loaders cache the files in the process. `next.config.ts` traces `data/` into the serverless bundle for `/` and `/api/*`.

## Tests

`npm test` runs 228 tests against the real catalog file and a stub model. They cover the CSV parser, catalog validation, alias resolution, product resolution, evidence selection, the prompt template, both guardrails, the draft service, the API route, and the Stage 2 pipeline (judge output parsing, the critical-failure rule, report numbers, and the pass bar).

## Limitations

- The grounding check is lexical. It catches invented ingredients, claims, numbers, currency, and free-from statements. It does not prove a sentence is semantically correct.
- A claim of absence that refers to the listing ("according to the ingredient list, it does not contain nuts") can pass. The handling notes ask for "not listed" wording.
- The pre-flight guard uses keyword patterns. An unusually phrased topic reaches the model, where the prompt rules and the grounding check still apply.
- A shopper synonym the catalog never prints is treated as a separate, unlisted name.
- Stage 2 verdicts are one judge model's reading of the rubric. The committed run batched six replies per call. The report's Limitations section records both.

## Roadmap

These are gaps already visible in the code, the dry run, or `draft-grading-report.md`. There is no separate issue tracker list beyond GitHub issues.

- Raise send-ready rate to the stage bar (72 of 120) by answering questions the page already answers, without inventing facts. All 58 failures in the committed report are that abstention. The prompt has not been edited in response to the 2026-12-05 run.
- Re-grade `evals/stage2/replay/stage1-live-2026-12-05.jsonl` with the current judge, which receives the page parts a note names rather than the note text. The committed 62/58 verdicts predate that change.
- Stop the grounding check from flagging ordinary words and shopper-used ids (`get`, `comes`, `priced`, `regardless`, `dsp`, `004` on Q-046, Q-052, Q-076, and Q-111).
- The pre-flight guard is keyword-based (`lib/guardrails/preflight.ts`). A topic phrased outside those patterns still depends on the prompt and the lexical check.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Open or claim an issue before a non-trivial pull request. [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md) describe how to report conduct and vulnerabilities.

## License

[MIT](LICENSE). Copyright (c) 2026 Jithin J Nair.

## Author

Built by [Jithin J Nair](https://github.com/Jithin-J-Nair).
