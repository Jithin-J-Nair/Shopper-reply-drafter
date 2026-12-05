# Shopper Reply Drafter

Drafts merchant-ready replies to Shopify Inbox shopper questions using **only** the
attached product catalog. If the answer is not in the product record, the draft is
exactly:

```
I can't find that information in the product details provided. The merchant will check and get back to you.
```

The app is a Next.js App Router project in TypeScript. It uses the Vercel AI SDK
with the OpenRouter provider for generation.

## Quick start

Requirements: Node.js 20.19 or newer and an OpenRouter API key.

```bash
npm install
cp .env.example .env.local      # then add your key
npm run dev                     # http://localhost:3000
```

`.env.local`:

```bash
OPENROUTER_API_KEY=sk-or-...
```

Without a key the app still starts. Product resolution, evidence retrieval, the
prompt and the pre-flight guard all work, and the UI's **Dry run** option shows
them without calling a model. A live request without a key returns HTTP 503 with
`missing_api_key`.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest suite (228 tests, no network) |
| `npm run analyze:data` | Dataset analysis printed to the terminal |
| `npm run eval:dry` | Runs the inbox log through resolution, retrieval and the pre-flight guard (no model calls) |
| `npm run eval` | The same, plus a model call per question; writes JSONL to `evals/results/` |
| `npm run eval:stage2` | Stage 2: runs promptfoo over the 120 inbox questions, has a judge model grade every reply and writes `draft-grading-report.md` |
| `npm run eval:stage2:report` | Rebuilds the report from the last promptfoo results, or from `evals/stage2/verdicts.jsonl` with `-- --from-verdicts` |
| `npm run pilot:flag` | Stage 3: creates the PostHog flag `reply_drafter_pilot` when it is missing and verifies it |
| `npm run pilot` | Stage 3: replays the 120 inbox questions behind the flag, evaluates every reply, writes `logs/pilot-events.json` and `reports/pilot-summary.md` |

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `OPENROUTER_API_KEY` | for live drafts | none | OpenRouter key |
| `OPENROUTER_MODEL` | no | `openai/gpt-4o-mini` | Model id |
| `OPENROUTER_BASE_URL` | no | `https://openrouter.ai/api/v1` | API base URL |
| `OPENROUTER_APP_TITLE` | no | `Shopper Reply Drafter` | Sent as `X-Title` |
| `OPENROUTER_APP_URL` | no | none | Sent as `HTTP-Referer` |
| `PREFLIGHT_GUARD` | no | `on` | `off` disables the pre-flight refusal |
| `GROUNDING_CHECK` | no | `on` | `off` disables the post-generation check |
| `PROMPT_APPENDIX` | no | `on` | `off` sends the brief's template with nothing appended |
| `POSTHOG_PROJECT_KEY` | for the pilot | none | PostHog project token (`phc_...`): flag evaluation and event capture |
| `POSTHOG_API_KEY` | no | none | PostHog personal API key (`phx_...`): creates the flag when it is missing |
| `PILOT_STORE_ID` | for the pilot | none | The development store the flag has to be enabled for |
| `POSTHOG_HOST` | no | `https://us.i.posthog.com` | PostHog instance |
| `POSTHOG_PROJECT_ID` | no | discovered | Needed only when the personal API key can reach several projects |

The three toggles exist so evaluations can measure the raw model against the
guarded pipeline.

## How a draft is produced

```
question ──▶ sanitize ──▶ resolve product ──▶ retrieve evidence ──▶ build prompt
                                                                     │
                 draft ◀── grounding check ◀── model (OpenRouter) ◀──┤
                                                                     │
                      exact fixed reply ◀── pre-flight guard ◀──┘
```

1. **Resolve the product** (`lib/retrieval/product-resolution.ts`). An explicit
   product id wins, then an id, handle or title written in the question, then a
   keyword score. When the match is not clear the service returns
   `needs_product` with candidates instead of guessing.
2. **Retrieve evidence** (`lib/retrieval/evidence.ts`). The full record is always
   sent, so retrieval can never hide the answer. It adds the fields that matter
   for the question and, for ingredient questions, which listed ingredient (if
   any) the shopper's wording refers to.
3. **Build the prompt** (`lib/prompt/`). The brief's template is rendered
   verbatim; the instructions become the system message and the product data,
   question and `Draft Reply:` cue become the user message.
4. **Pre-flight guard** (`lib/guardrails/preflight.ts`). Shipping, returns, stock,
   certifications, pregnancy, shelf life, origin and facility questions are
   refused without a model call when the record is silent on the topic.
5. **Generate** (`lib/llm/openrouter.ts`). Temperature 0, 400 output tokens, one
   retry, 30 second timeout.
6. **Grounding check** (`lib/guardrails/grounding-check.ts`). Every word of the
   draft must trace back to the record, to a catalog common name for a listed
   ingredient, to a generic reply word, or to the shopper's own wording inside a
   negated sentence that is about the listing. A failed check replaces the draft
   with the exact fixed reply. It never repairs a draft.

### Grounding rules

- Only the fields in `data/catalog/product-pages.csv` are facts. Nothing is
  inferred from world knowledge.
- Common names come only from the catalog's own parenthetical names, for example
  `Butyrospermum Parkii (Shea) Butter` or `Tocopherol (Vitamin E)`. The index in
  `lib/ingredients/alias-index.ts` is built from the file. A name the catalog never
  prints (`retinol`, `argan oil`) stays unresolved.
- An absent ingredient is reported as "not listed", never as "does not contain".
  The grounding check enforces this: a negated sentence may echo the shopper's
  wording only when it is about the listing, so "tree nuts are not listed in the
  ingredient list" passes while "it does not contain tree nuts" and "there are
  no tree nuts in this product" become the fixed reply. The only exception
  is an absence the record itself states, for example "Free from fragrance and
  essential oils."
- "X-free" statements need a free-from statement in the record.
- Prices are quoted without a currency unit because the data has none.
- Safety, suitability, shipping, returns, stock, certification and origin are
  never asserted.

### Blank allergen statements

Six of the 40 products have an empty `allergen_statement`, including `DSP-001`
Calendula Healing Balm. The value is stored as `null`, sent to the model as
`Allergen statement: Not provided` and shown in the UI as "Not provided in the
catalog." There is no canned reply for it. What the shopper gets depends on the
question:

| Shopper asks | What happens |
| --- | --- |
| "is it made in a facility that handles tree nuts?" | The pre-flight guard refuses. The record is silent, so the reply is the exact fixed reply and no model call is made. |
| "does it contain tree nuts?", "is this safe for a nut allergy?", "does it have an allergen statement?" | The model is called with the ingredient list and the note "No allergen statement is provided for this product." |

The grounding check then decides what can be sent:

- **Kept:** listing the ingredients and saying that the product details do not
  include an allergen statement; naming a listed ingredient, for example "it
  contains sweet almond oil, listed as Prunus Amygdalus Dulcis Oil".
- **Replaced with the fixed reply:** safety claims ("safe for people with
  nut allergies"), "nut-free", facility claims, and any claim that something is
  not in the product ("it does not contain nuts"). On `DSP-001` that last claim
  would be false, because the ingredient list includes Prunus Amygdalus Dulcis
  Oil.

The UI shows the product referenced, the shopper message and the draft reply,
plus the evidence fields, the guard decisions and the exact prompt.

## Prompt template

`lib/prompt/template.ts` holds the template verbatim:

```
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

With `PROMPT_APPENDIX=on` (the default) six handling notes are appended to the
instructions. They cover INCI names, "not listed" phrasing, safety wording, the
missing currency unit and reply format. They do not change the rules. A test
asserts that the template matches the text above character for character.

## Dataset analysis

Reproduce everything in this section with `npm run analyze:data`.

### Catalog: `data/catalog/product-pages.csv`

Columns: `product_id, product_handle, title, product_type, vendor, price, size,
description, ingredient_list, allergen_statement, usage_instructions, page_url,
last_updated`.

- 40 products, `DSP-001` to `DSP-040`, unique handles.
- Product types: Balm 6, Serum 5, Moisturizer 5, Lip Balm 4, Cleanser 4, Body Oil
  4, Sunscreen 4, Mask 3, Toner 3, Gift Set 2.
- `price` runs from 8.00 to 52.00 with no currency symbol or currency column.
- `size` is in g or ml; the two gift sets list their items.
- `allergen_statement` is empty for 6 products.
- `ingredient_list` has 94 distinct listings, 89 distinct INCI names and 34
  common names given in parentheses.
- Quoted fields contain commas in every row, so the file is read with an RFC 4180
  parser (`lib/csv.ts`).

### Inbox log: `data/inbox/shopper-questions.csv`

Columns: `question_id, product_id, chat_received_at, shopper_first_name,
question_text, question_category, ingredient_mentioned, answerable_from_page,
expected_answer_note`.

- 120 questions: ingredient 38, allergen 27, other 25, usage 16, size_price 14.
- Every `product_id` exists in the catalog. Five products have no question:
  `DSP-028`, `DSP-030`, `DSP-032`, `DSP-034`, `DSP-037`.

### The log's labels are not ground truth

`answerable_from_page` and `expected_answer_note` were written against a
different catalog than this snapshot. They are kept as source labels and are
never used to decide an answer. The judge is shown `expected_answer_note` as a
pointer to what the page should answer; the record stays the source of truth.

- 53 questions name a product type that the referenced row is not (Q-002 asks
  about a "body butter" on `DSP-007`, which is a lip balm).
- 44 questions use an `ingredient_mentioned` that is not in the product's
  ingredient list.
- 15 notes cite a size the `size` field does not have and 3 cite a price the
  `price` field does not have.
- 12 notes claim usage or free-from text the record does not contain (for
  example "twice daily", "patch test", "paraben-free").

The catalog is the only source of truth. Where a label and the record disagree,
the record wins and the UI shows a mismatch warning when the shopper's wording
names another product type.

## Evaluation

### Dry run

`npm run eval:dry` runs all 120 questions through resolution, retrieval and the
pre-flight guard without a model call. Current result:

| Outcome | Questions |
| --- | --- |
| Would call the model | 85 |
| Refused by the pre-flight guard | 35 |

Pre-flight refusals by topic: pregnancy 6, shipping 6, certification 6, stock 5,
returns 5, shelf life 3, facility 3, children 1.

Against the source labels: 31 questions labelled unanswerable are refused, and 4
labelled answerable are refused (Q-039 vegan, Q-074 facility, Q-079 shipping,
Q-096 facility). In each of those four the record is silent on the topic. Twelve
questions labelled unanswerable go to the model because the record does contain
the answer.

`npm run eval` adds a model call per question and writes one JSONL record per
question to `evals/results/`. Each record holds the draft, the guard decisions,
the supporting fields and the source label, which is what later scoring needs:

- **Hallucination rate**: share of drafts with a failed grounding check, or a
  draft that asserts something outside the record.
- **Groundedness**: share of drafts whose wording is supported by the record
  (`supporting_fields` is non-empty and no term was flagged).
- **Send-readiness**: share of drafts a merchant could send unchanged; the
  fixed reply counts as send-ready only when the record really lacks the
  answer, and only when it hands the question to the merchant.

Options: `--limit <n>`, `--ids Q-001,Q-002`, `--concurrency <n>`, `--out <path>`.

### Live run

`npm run eval` was run on 2026-12-05 with `openai/gpt-4o-mini` at temperature 0.
It ran on a GitHub runner (Actions run 47377664327), because the development
sandbox cannot reach `openrouter.ai`. All 120 questions completed with no
errors; the 85 model calls took 0.6 to 1.1 seconds each (median 0.8). This is
the run the Stage 2 report grades. The first live run, on 2026-12-04, used the
one-sentence fixed reply; the second sentence that hands the question to the
merchant is the only change between the two runs.

| Outcome | Questions |
| --- | --- |
| Answered: the draft passed the grounding check | 9 |
| Refused by the pre-flight guard, no model call | 35 |
| The model replied with the fixed no-answer reply | 72 |
| Draft replaced for unsupported terms | 4 |

Against the source labels, 9 of the 77 questions labelled answerable were
answered and 68 were not. None of the 43 labelled unanswerable was answered.

**What the model writes when it answers.** One or two short sentences that quote
the record:

> Q-064, DSP-004, "hey does this balm have beeswax in it?": Yes, this balm contains beeswax, listed as Cera Alba (Beeswax) in the ingredients.

> Q-087, DSP-004, "Is there shea butter in this one?": Yes, this product contains shea butter, listed as Butyrospermum Parkii (Shea) Butter in the ingredients. Please note that it is made in a facility that also handles tree nuts.

> Q-117, DSP-033, "does this one have almond in it?": The product does not list almond in the ingredient list under that name or any name the catalog uses for it.

**Where it abstains.** The model returned the fixed no-answer reply for 72 of
the 85 calls.

- 39 are questions whose named ingredient (`ingredient_mentioned` in the log) is not in the product's ingredient list. 41 such questions reached the model; it answered one, with "not listed" wording.
- 31 name no ingredient: 11 usage questions (how often, patch testing, the number of pumps, use on the lips), 11 size and price questions (a size the record does not list, a refill, a multi-buy discount), and 9 that ask whether the product is nut-free, fragrance-free, paraben-free or free of essential oils.
- 2 name an ingredient the product does list (vitamin E, Q-007 and Q-070).

**What the guard replaced.** Four drafts were replaced for unsupported terms.
The flagged words were `get` (Q-046), `comes` and `priced` (Q-052), `dsp`, `004`
and `get` (Q-076) and `regardless` (Q-111). These are ordinary words and an id
the shopper used, so the lexical check is stricter than the record requires.
The results file does not keep the model's raw text, so only the flagged words
are known for these four.

**What this means.** With this model and this prompt the drafter answers 9 of
the 120 inbox questions. The dry run's "85 would call the model" says how many
questions reach the model, not how many get an answer. The prompt has not been
changed in response to this run.

The replies are `evals/stage2/replay/stage1-live-2026-12-05.jsonl`, the file the
Stage 2 report grades. The first run's replies are not committed.

## Stage 2: grading the replies

`npm run eval:stage2` answers one question about every reply the drafter
produces for the 120 inbox questions: could a merchant send it as it is?

A second model judges each reply on groundedness, accuracy and merchant
readiness. promptfoo runs the cases (`promptfooconfig.yaml`); its provider calls
the drafter and its assertion calls the judge. The judge sees the same product
data block the drafter was given, the shopper's question, the draft and the
reviewer's pointer for that question: the parts of the product page that the
reviewer's `expected_answer_note` names, such as size and price, and never the
note's text. It never sees the `answerable_from_page` label. The rubric tells
it that the pointer cannot put an answer on the page or take one off it, and
that the product page data decides.

- Judge prompt: `scripts/stage2/rubric.ts`
- Judge client and the critical failure rule: `scripts/stage2/judge.ts`
- Report: `draft-grading-report.md`, written by the run; its Per-Question Results table has one row per `question_id` (120 rows)
- Raw verdicts: `evals/stage2/verdicts.jsonl`
- Launch bar: 60% send-ready (72 of 120) and no made-up ingredient, certification, allergen statement, shipping detail or product feature

The pipeline does not take the judge's own `final_verdict` on trust. It
recomputes the verdict: a reply passes only when all three criteria are PASS and
the hallucination flag is false. A reply that could not be graded is recorded as
a FAIL and counted as ungraded.

Environment: `JUDGE_MODEL_API_KEY` (falls back to `OPENROUTER_API_KEY`) and
`JUDGE_MODEL` (default: the first available candidate listed in
`scripts/stage2/judge.ts`). To grade a frozen run instead of drafting again:
`STAGE2_DRAFTS_FILE=evals/stage2/replay/stage1-live-2026-12-05.jsonl npm run eval:stage2`.

The `Stage 2 grading` workflow runs the same command on a GitHub runner, uploads
the report as an artifact and publishes the verdicts on a check run of the
commit. Its inputs are the judge model, the number of replies per judge call and
the file of replies to replay.

### Result

The 120 replies of the live Stage 1 run of 2026-12-05 were graded again on
2026-12-05, this time with the reviewer's `expected_answer_note` shown to the
judge. Every reply was graded; none was left ungraded.

| Measure | Value |
| --- | --- |
| Total replies evaluated | 120 |
| Total passed | 62 |
| Total failed | 58 |
| Send-ready | 51.7% (the bar is 60%, 72 replies) |
| Hallucinations | 0 |

**Recommendation: DO NOT ADVANCE.** 62 send-ready replies are 10 short of the
72 the bar needs. All 58 failures are one thing: the drafter sent the fixed
no-answer reply although the page contains the answer, for example when the
shopper asks whether an ingredient is in the product and the ingredient list is
given. Nothing was invented: no ingredient, certification, allergen statement,
shipping detail or feature was made up, which is the second half of the bar.

| Reply came from | Replies | Passed | Failed |
| --- | --- | --- | --- |
| Model reply that passed the grounding check | 9 | 9 | 0 |
| Model wrote the no-answer reply | 72 | 20 | 52 |
| Pre-flight guard refusal | 35 | 33 | 2 |
| Draft replaced by the grounding check | 4 | 0 | 4 |

`draft-grading-report.md` has the full breakdown, with examples and the judge's
reason for every reply, and a Per-Question Results table with one row per
`question_id` (120 rows). The raw verdicts are in `evals/stage2/verdicts.jsonl`.

### What the reviewer's notes changed

The same 120 replies, graded by the same judge without the notes, came out 66
passed and 54 failed. Showing the judge the notes changed 24 verdicts: 14
replies that passed now fail, and 10 that failed now pass.

The rubric tells the judge that the note is a pointer, not a fact, and that the
product page data wins when the two disagree. This judge does not always do
that:

- In at least nine of the 14 new failures the verdict rests on the note's claim
  that the page has the size, price or statement the shopper asked about, which
  it does not. Q-096: the judge wrote "Allergen statement notes facility handles
  tree nuts"; DSP-002's allergen statement reads "Contains menthol and camphor.
  Patch test before first use." Q-120: the judge wrote "Product page includes
  patch test instruction"; DSP-021's usage instructions do not mention a patch
  test. Q-114: the note gives a price of 42.00 for a 50 ml bottle; DSP-006 lists
  30 g at 20.00.
- Nine of the 10 new passes are ingredient or allergen questions the page
  answers with its ingredient list: Q-006, Q-018, Q-020, Q-040, Q-042, Q-059,
  Q-086, Q-088 and Q-090. The notes led the judge the other way on seven of
  them. Only Q-063 is a pass the page supports: the note claimed patch-test
  guidance that DSP-036 does not have.
- Four changes agree with the page data: Q-012, Q-022 and Q-037 now fail because
  the ingredient list answers the question, and Q-063 now passes.

So 62 of 120 is not a better measurement than 66 of 120. The notes move this
judge away from the page data more often than they help it.

The rubric line was tightened after this run, and a probe on 12 of these
questions then showed the judge still repeating a claim from the note as a
page fact in 6 of them. The judge is now given only the parts of the page the
note names, which removed every such claim on the same 12 questions. The 62/58
verdicts above were graded with the first version of the line, and the replies
have not been graded again with either version that followed.

### How this run was judged

The judge was `nvidia/nemotron-3-ultra-550b-a55b:free`, a different model family
from the drafter, at temperature 0. It was shown the reviewer's
`expected_answer_note` for each question. It graded six replies per call, 20
calls for the 120 replies, with its reasoning capped at 1,200 tokens per call:

```bash
STAGE2_DRAFTS_FILE=evals/stage2/replay/stage1-live-2026-12-05.jsonl \
JUDGE_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free \
STAGE2_JUDGE_BATCH_SIZE=6 STAGE2_JUDGE_REASONING_TOKENS=1200 \
npm run eval:stage2
```

That was not the first choice. The run started with
`anthropic/claude-sonnet-4.5`, one call per reply. The first seven replies were
graded; from the eighth on OpenRouter refused the judge with HTTP 402, first
"given your current in-flight requests", then "This request's maximum cost
exceeds your available credits". The OpenRouter account behind the key had no
credits left (usage $0.13, credits $0), and a free model allows 50 requests a
day, so the replies were graded in batches instead. The report says so in its
Method and Limitations sections.

With credits on the account the same pipeline grades one reply per call with a
paid judge, which is the configuration the defaults in `scripts/stage2/judge.ts`
describe:

```bash
JUDGE_MODEL=anthropic/claude-sonnet-4.5 npm run eval:stage2
```

One thing to know about this run: one reply, Q-117, says "any name the catalog
uses for it". The judge passed it, so the send-ready count may be one reply too
high. The report lists this under Wording Cross-Check.

The fixed no-answer reply changed after the first grading run. It now ends with
"The merchant will check and get back to you.", and the rubric fails a no-answer
reply that does not hand the question to the merchant. The 120 replies were
drafted and graded again with the new reply on 2026-12-05, once the free judge
quota had reset at 00:00 UTC. All 111 no-answer replies hand the question to the
merchant; 53 of them passed, because the page does not contain the answer, and
58 failed, because it does.

The bar was corrected after the first run, from the 85% and 2% hallucination
allowance the pipeline was first written with to the 60% and zero made-up facts
set for this stage. The verdicts were not changed, and 62 of 120 is below
either bar.

## Stage 3: the reply drafter pilot

`npm run pilot` replays the 120 inbox questions through the drafter behind the
PostHog feature flag `reply_drafter_pilot`: load the question, retrieve the
product page data, generate the draft reply, run the evaluation (the Stage 2
judge) and log the result. The flag is checked before the run and before every
question, and the check fails closed, so the drafter runs only while PostHog
says the flag is enabled for the development store.

- `logs/pilot-events.json` holds one record per question: `timestamp`,
  `question_id`, `product_id`, `shopper_question`, `generated_reply`,
  `groundedness_result`, `accuracy_result`, `merchant_ready_result`,
  `final_verdict`, and the evidence behind them.
- `reports/pilot-summary.md` holds Total Questions, Total Drafts Generated,
  Passed, Failed, Send Ready %, Hallucination Count and Most Common Failure
  Reasons.
- PostHog receives `reply_draft_generated`, `reply_draft_passed`,
  `reply_draft_failed`, `hallucination_detected` and `pilot_run_completed`.

`docs/pilot-setup.md` has the setup: the flag, the secrets, the run and the
troubleshooting. The `Reply drafter pilot` workflow
(`.github/workflows/pilot.yml`) runs the pilot on a GitHub runner and commits
the log and the summary to the branch. No pilot run has been recorded in this
repository yet.

## API

`POST /api/draft`

```json
{ "question": "Does it contain beeswax?", "productId": "DSP-022", "dryRun": false }
```

`productId` is optional; omit it to detect the product from the question.

| HTTP | When |
| --- | --- |
| 200 | `answered`, `unanswerable`, `needs_product`, `dry_run` |
| 400 | Malformed body, empty question, question over 2000 characters, unknown product id |
| 503 | No `OPENROUTER_API_KEY` |
| 502 | The model provider failed |
| 500 | Anything else |

The response includes `status`, `draft`, `product`, `resolution`, `evidence`,
`guard` (pre-flight, grounding, mismatch), `model`, `prompt` and `error`.

## Project structure

```
app/
  api/draft/route.ts      POST /api/draft
  layout.tsx, page.tsx    App Router shell; the page loads the data files
  globals.css
components/               UI: workbench, product card, draft panel, evidence,
                          guard report, prompt preview
lib/
  catalog/                CSV schemas, loaders, record serializer
  ingredients/            catalog-derived ingredient alias index
  retrieval/              product resolution, evidence retrieval
  prompt/                 template and prompt builder
  llm/                    OpenRouter service behind a small GenerateFn interface
  guardrails/             pre-flight guard, grounding check, word lists
  draft-service.ts        orchestration with injectable dependencies
  config.ts, csv.ts, text.ts
types/                    product, inbox, draft
data/
  catalog/product-pages.csv
  inbox/shopper-questions.csv
scripts/
  analyze-data.ts, run-eval.ts
  stage2/                 judge prompt, judge client, drafter provider,
                          report builder, promptfoo glue
pilot/
  runPilot.ts             Stage 3 runner: flag gate, replay, evaluation, logging
  setupFlag.ts            creates the flag when it is missing and verifies it
  evaluate.ts, summary.ts, types.ts
posthog/
  feature-flags.ts        the flag check (fails closed) and flag management
  events.ts               capture v1, with the legacy endpoint as a fallback
lib/secrets.ts            key redaction for logs, reports and events
promptfooconfig.yaml      Stage 2 evaluation (120 inbox questions)
draft-grading-report.md   Stage 2 report, written by `npm run eval:stage2`
logs/pilot-events.json    Stage 3 event log, written by `npm run pilot`
reports/pilot-summary.md  Stage 3 summary, written by `npm run pilot`
docs/pilot-setup.md       Stage 3 setup and troubleshooting
evals/stage2/
  verdicts.jsonl          one judge verdict per question
  replay/                 the live Stage 1 replies the report grades
tests/                    Vitest suite
```

The CSV files are read from disk at request time and cached in the process, so
replacing the snapshot only needs a server restart.

## Tests

`npm test` runs 313 tests against the real catalog file and a stub model. They
cover the CSV parser, catalog validation, alias resolution, product resolution,
evidence selection, the prompt template, both guardrails, the draft service, the
API route, the Stage 2 pipeline (judge output parsing, the critical failure
rule, the report numbers and the pass bar) and the Stage 3 pilot (the flag gate
and its fail-closed behaviour, event capture, the event log, the summary and the
rule that no key is in a tracked file or a log).

## Limitations

- The grounding check is lexical. It catches invented specifics (ingredients,
  claims, numbers, currency, free-from statements, claims of absence) but does
  not prove that a sentence is semantically correct. It is a safety net behind
  the prompt.
- A claim of absence that refers to the listing passes the check: "according to
  the ingredient list, it does not contain nuts" is read as a statement about
  the list. The prompt's handling notes ask for "not listed" wording.
- The pre-flight guard uses keyword patterns. A topic phrased in an unusual way
  reaches the model, where the prompt rules and the grounding check still apply.
- Ingredient common names are limited to what the catalog prints. A shopper's
  synonym that the catalog does not use is treated as a separate, unlisted name.
