# TASK-VS-165: slip-system: adapter for a second slip-verification provider, off and not wired

Earth asked on 2026-12-25 for the adapter first: build it with tests, keep it off, and do not connect it to the real verify path. It is the adapter half of rollout step 3 in ADR-VS-0002. Steps 1 and 2 (record the provider, choose a provider per slip) are not part of this run.

## Scope

`slip-system` only:

- One new adapter in `internal/repositories/` that implements the existing `ports.BankRepository`.
- `configs/config.go`: a config struct for it. The running service does not load it.
- `internal/models/bank.go`: two cause classes for the log.
- `.env.example`: the variable names, no values. The provider is named in the private repo only, not in this public run.
- Tests against a local HTTP server that serves the provider's documented responses, and a separate test, behind a build tag, for the provider's real test mode.

Out of scope: `cmd/main.go`, provider choice, slip-api, slip-contracts, staging, production, webhooks.

## Behaviour

| Provider answer | Result in slip-system |
|---|---|
| Passed, live key | `0000` with the transfer, in KBank's shape |
| Passed with warnings | Same. The warnings are not read. As with KBank, slip-system does not check amount or age |
| Rejected by the bank | `8404`, so the not-found quota rule applies |
| Any documented error | Never a verdict on the slip, and not resent by the proxy. 429 keeps its wait time |
| Timeout, dropped connection, `internal_error` | One lookup of the stored result, never a second send |
| Simulated result, or an answer about another slip | Unusable, never verified |

## Acceptance

- [x] Every case in the provider's "Test mode" section has a test.
- [x] Every reason in the provider's error table has a test.
- [x] The tests were seen failing before the code they check existed. A few that were added during the review for behaviour that was already right were checked by breaking the code instead.
- [x] The whole slip-system suite passes with Redis: 175 passed, 0 failed, 0 skipped (ev-002).
- [x] `cmd/main.go` is unchanged (ev-002).
- [x] Independent review posted on the PR before the merge: approve at `7b45e3f` (ev-003).
- [x] Merged into `main` on Earth's word, as `4c2e703`. CI on `main` passed, no deploy ran, and `staging` and `prod` did not move (ev-004).

## Review rounds

[SparqLab/slip-system#33](https://github.com/SparqLab/slip-system/pull/33). The first verdict was "request changes". Fixed after it:

- A timeout looked like the caller's own deadline, and a 503 or a refusal was a code that the Service Connect proxy resends at once. Now nothing resends a slip after it reached the provider.
- A redirect sent the slip up to 10 times, and Go's HTTP/2 client could resend it by itself. The adapter follows no redirect and uses HTTP/1.1 only.
- Amounts of zero or less, and answers without the sending bank, no longer count as verified.

## Open, not blocking this run

- The test-mode run against the provider's real API needs a test key from Earth.
- For the step that connects it: circuit breaker, concurrency cap, the provider's shared rate limit, and the request id in the log line. Also count the 502 answers: nothing is resent after the slip was sent, and TASK-VS-028 showed that such a rule can raise them. The stored-result lookup should cover most of them, which is not measured.
- Before any customer slip is sent: the operator settles terms and limits with the provider.
