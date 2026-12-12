# Contributing

Thanks for helping improve Shopper Reply Drafter. The maintainer reviews every pull request before it is merged. Pull requests that skip the rules below may be closed.

## Before you write code

Open or claim an issue before any non-trivial pull request. Comment on the issue so it is clear you are working on it.

A trivial pull request is a typo, a broken link, or a comment that does not change behavior. Everything else needs an issue: behavior, prompts, guardrails, evaluation, dependencies, CI, and docs that change what the project claims.

One focused change per pull request. Split unrelated edits.

## Branch names

```text
<type>/<short-description>
```

Use a Conventional Commit type: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, or `build`. Lowercase, hyphenated, and specific. Example: `fix/grounding-ordinary-words`.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>(<optional scope>): <imperative summary>
```

Examples:

```text
fix(grounding): reject an absence claim the record does not state
docs: describe the stage 2 judge pointer
test(preflight): cover an unusually phrased shipping question
```

## Local checks

Node.js 20.19 or newer. From a clean checkout:

```bash
npm install
npm run lint
npm run typecheck
npm test
npm run build
```

All four must pass before you open the pull request. `npm test` is the Vitest suite and does not call the network. Live evaluation (`npm run eval`, `npm run eval:stage2`) needs an OpenRouter key and is not required for a change that does not touch drafting or grading. If your change does, say in the pull request what you ran.

## Dependencies

Do not add, upgrade, or remove a dependency unless the linked issue discusses it first. Prefer the libraries already in `package.json`.

## Secrets and personal data

Do not commit secrets, credentials, API keys, tokens, `.env.local`, or personal data. Environment variable names belong in `.env.example` with empty values. If you find a committed secret, do not paste it into an issue. Use the process in [SECURITY.md](SECURITY.md).

## Generated code

You may use tools to draft a change. Review every line before you open the pull request. Do not submit generated or bulk AI-dumped code that you have not reviewed and cannot explain. Untested dumps will be closed.

## Pull requests

Use the pull request template. Link the issue. Describe the behavior change and how you checked it.

The maintainer reviews every pull request before merge. Review comments are part of the change: respond or update the branch. A pull request that ignores these rules may be closed without merge.

## Conduct

[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) applies to issues, pull requests, and any other space where you represent this project.
