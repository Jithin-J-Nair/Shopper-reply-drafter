Starts the one-off Stage 2 re-run in .github/workflows/stage2-re-run.yml.

The run drafts all 120 replies again with the fixed no-answer reply that defers
to the merchant, then grades them with the updated rubric. It waits for the free
judge quota to reset at 00:00 UTC on 2026-12-05 before it spends a judge call.

Delete this file and the workflow once the verdicts have been collected.
