# Reply drafter pilot: setup

The pilot replays the 120 Shopify Inbox questions in
`data/inbox/shopper-questions.csv` through the Stage 1 drafter, evaluates every
reply with the Stage 2 judge and records the result. It runs only while the
PostHog feature flag `reply_drafter_pilot` is enabled for the development store.

| File | What it holds |
| --- | --- |
| `pilot/runPilot.ts` | The runner: flag gate, replay, evaluation, logging, PostHog events |
| `pilot/setupFlag.ts` | Creates the flag when it is missing and verifies it |
| `posthog/feature-flags.ts` | The flag check, which fails closed, and the flag management calls |
| `posthog/events.ts` | Sends the pilot events to PostHog |
| `logs/pilot-events.json` | One record per replayed question, plus the run they belong to |
| `reports/pilot-summary.md` | Total Questions, Total Drafts Generated, Passed, Failed, Send Ready %, Hallucination Count, Most Common Failure Reasons |

## 1. The flag

The flag is a boolean release toggle with the key `reply_drafter_pilot`:

| Condition set | Property | Rollout |
| --- | --- | --- |
| 1 | Person property `distinct_id` equals the development store | 100% |
| 2 | All users | 0% |

Condition sets are read top to bottom and the first one that matches decides,
so the development store is enabled and every other store is disabled. The
pilot sends the store identifier as the `distinct_id` and as the person property
`store_id` with every check, so a flag that targets `store_id` instead of
`distinct_id` works the same way.

### Create it with the script

```bash
npm run pilot:flag                 # creates the flag if it is missing, then verifies it
npm run pilot:flag -- --update     # also replaces the release conditions of an existing flag
```

The script never changes a flag that already exists unless `--update` is
passed, because the PostHog update endpoint replaces the release conditions
instead of adding to them. It needs `POSTHOG_API_KEY`; without that key it only
verifies the flag through the project token.

### Create it by hand

1. PostHog → **Feature flags** → **New feature flag** → **Release toggle**.
2. Key `reply_drafter_pilot`, name `Reply drafter pilot`.
3. First condition set: person property **Distinct ID** (key `distinct_id`)
   **equals** the development store, rollout **100%**.
4. Second condition set: **All users**, rollout **0%**.
5. Save and make sure the flag is enabled.

If the property picker does not offer Distinct ID, use the person property
`store_id` instead.

## 2. Secrets

Secrets live only in environment variables. `.env.local` is ignored by Git
(`.gitignore` has `.env*` with `!.env.example`), and `.env.example` lists the
names with empty values.

| Variable | Where to get it | Used for |
| --- | --- | --- |
| `POSTHOG_PROJECT_KEY` | PostHog → Project settings → Project variables → Project API key (`phc_...`) | Evaluating the flag and sending the events |
| `POSTHOG_API_KEY` | PostHog → Account settings → Personal API keys (`phx_...`), scopes `feature_flag:read` and `feature_flag:write` | Creating the flag when it is missing and recording its definition |
| `OPENROUTER_API_KEY` | OpenRouter | The drafter and the judge |
| `PILOT_STORE_ID` | The development store's Shopify domain or numeric store id | The store the flag has to be enabled for |
| `POSTHOG_HOST` | Optional. `https://us.i.posthog.com` (default), `https://eu.i.posthog.com` or a self-hosted URL | Which PostHog instance to call |
| `POSTHOG_PROJECT_ID` | Optional. PostHog → Project settings | Needed only when `POSTHOG_API_KEY` can reach several projects or lacks `project:read` |

The project token is a write key for the project's events, so it is treated as
a secret here: it is never committed, never printed and never written to a log.

### GitHub Actions

Settings → **Secrets and variables** → **Actions** → **New repository secret**
for `POSTHOG_PROJECT_KEY` and `POSTHOG_API_KEY`. `OPENROUTER_API_KEY` is
already there.

### A local run

```bash
OPENROUTER_API_KEY=...
POSTHOG_PROJECT_KEY=...
POSTHOG_API_KEY=...
PILOT_STORE_ID=inbox-pilot-dev.myshopify.com
```

in `.env.local`.

## 3. Run

### GitHub Actions

Actions → **Reply drafter pilot** → **Run workflow**, enter the store
identifier and run it. The workflow prepares the flag, runs the pilot, uploads
`logs/pilot-events.json` and `reports/pilot-summary.md` as the `pilot-evidence`
artifact and commits both files to the branch.

| Exit code | Meaning |
| --- | --- |
| 0 | Every selected question was replayed and graded |
| 2 | The run completed, but a reply could not be graded |
| 3 | The flag gate blocked the run; nothing was drafted |
| 4 | The run stopped before every question was replayed |
| 1 | A usage or configuration error |

### Locally

```bash
npm run pilot:flag
npm run pilot                        # all 120 questions
npm run pilot -- --limit 5           # the first five, as a smoke test
npm run pilot -- --ids Q-001,Q-002
```

The judge is the Stage 2 judge and takes the same settings:
`JUDGE_MODEL`, `STAGE2_JUDGE_BATCH_SIZE` (replies per call) and
`STAGE2_JUDGE_REASONING_TOKENS`. A free OpenRouter model allows 50 requests a
day, so 120 replies are judged in 20 calls of 6.

## 4. The event log

`logs/pilot-events.json` has a `run` object and an `events` array with one
record per question:

| Field | Meaning |
| --- | --- |
| `timestamp` | When the record was written |
| `question_id`, `product_id` | The inbox question and the product page it is about |
| `shopper_question` | The question text from the inbox log |
| `generated_reply` | The reply the drafter produced, or `null` when it produced none |
| `groundedness_result`, `accuracy_result`, `merchant_ready_result` | The judge's three criteria, `PASS` or `FAIL` |
| `final_verdict` | `PASS` only when all three pass and nothing was made up |
| `hallucination`, `failure_reason`, `judge_reason`, `graded` | Why the reply failed, or why it could not be graded |
| `draft_source`, `draft_status`, `preflight_topic`, `grounding_reason`, `flagged_terms` | Which part of the drafter produced the reply |
| `question_category`, `drafter_model`, `judge_model`, `latency_ms` | Context |
| `store_id`, `flag_key`, `pilot_run_id` | The gate and the run |
| `posthog_events` | The events sent for this question and whether PostHog stored them |

A reply that could not be graded is recorded as `FAIL` with `graded: false`, so
the totals always cover every question.

## 5. The PostHog events

| Event | Sent when | Main properties |
| --- | --- | --- |
| `reply_draft_generated` | A reply was produced | `question_id`, `product_id`, `generated_reply`, `draft_source`, `latency_ms` |
| `reply_draft_passed` | The final verdict is `PASS` | the three criteria, `final_verdict`, `judge_reason` |
| `reply_draft_failed` | The final verdict is `FAIL` | the three criteria, `failure_reason`, `judge_reason`, `graded` |
| `hallucination_detected` | The judge found a made-up fact | `failure_reason`, `judge_reason`, `generated_reply`, `flagged_terms` |
| `pilot_run_completed` | Every question was replayed | the seven summary numbers, models, duration |
| `$feature_flag_called` | Every flag check | `$feature_flag`, `$feature_flag_response`, `$feature_flag_reason` |

Every event also carries `pilot_run_id`, `store_id`, `flag_key` and
`$feature/reply_drafter_pilot`. The shopper's question text and name are not
sent to PostHog; they stay in the event log in this repository.

Events are sent through capture v1, which reports a result for each event. An
instance that does not serve capture v1 is detected by its 404 answer and the
events are sent to the legacy `/batch` endpoint instead.

## 6. Safety rules

- The drafter is called only after PostHog answers that the flag is enabled for
  the development store. The flag is checked before the run and again before
  every question.
- The check fails closed. A missing token, an unreachable PostHog, a non-2xx
  answer, a flag PostHog did not return, a quota-limited answer and
  `errorsWhileComputingFlags` all mean "not enabled".
- Before the first question the flag is also evaluated for
  `reply-drafter-pilot-canary-store`, which is not a real store. If PostHog
  enables the flag for it, the flag is not limited to the development store and
  the run is blocked.
- The Stage 1 rules are unchanged: product page data only, no outside
  knowledge, no invented ingredients, allergen statements, certifications or
  free-from claims, and the fixed no-answer reply with the merchant hand-off
  when the page does not answer.
- Keys are redacted from the log, the report, the events and every error
  message. `tests/pilot-secrets.test.ts` checks that `.env.local` is ignored and
  that no tracked file and no pilot log contains a key.

## 7. Troubleshooting

| Message | Cause | Fix |
| --- | --- | --- |
| `POSTHOG_PROJECT_KEY is not set` | The project token is missing | Add the secret or the variable |
| `not enabled for the development store (flag_not_found)` | The flag does not exist in the project | Run `npm run pilot:flag`, or create the flag by hand |
| `not enabled for the development store (http_401)` | The token is wrong, or the host is the wrong region | Check `POSTHOG_PROJECT_KEY` and `POSTHOG_HOST` |
| `not enabled for the development store (request_failed)` | PostHog could not be reached | Check the host and the network |
| `enabled for reply-drafter-pilot-canary-store` | The flag is on for stores other than the development store | Fix the release conditions, or run `npm run pilot:flag -- --update` |
| Exit code 2 | The judge could not grade a reply, often the daily request quota of a free model | Read `reports/pilot-summary.md`; run again after the quota resets |
