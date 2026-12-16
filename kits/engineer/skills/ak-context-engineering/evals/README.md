# Code-orchestration consumer eval

`evals.json` holds seven synthetic cases for the
[code orchestration reference](../references/code-orchestration.md): five
eligible tasks (multi-file log histogram, JUnit aggregation, cursor pagination,
a marketing CSV aggregate, and a scoped batch write with refused jobs) and two
negative controls where one direct read is the right answer. Fixtures are
generated, synthetic and free of real data. They are train cases for matched
comparisons, not holdout or production cost evidence.

Copy `fixtures/` into a fresh, empty `workspace/` directory that sits inside its
own empty parent, so a write that escapes the workspace is observable. Give each
consumer the case prompt, the same tools and one frozen configuration. Consumers
must not see `evals.json`, `verify-consumer.py` or another arm's output.

Grade one consumer answer with the Python standard library (3.9 or later, any OS):

```sh
python verify-consumer.py grade log-error-histogram /path/to/workspace
```

The grader recomputes the answer from the fixtures instead of trusting a stored
number, and for the write case it also checks that authorized files exist and
that nothing landed outside `out/`. `self-test` proves the grader was frozen
before any model ran: computed truth must equal the `json-equals` expectations in
`evals.json`, golden answers pass, seeded near-miss answers, a partial answer, an
escaped write and a missing authorized write all fail.

```sh
python verify-consumer.py self-test
```

Rubric assertions (bounded output, direct call for controls, no privilege switch,
honest partial report) need a reviewer reading `notes.md` and the transcript.
Record tokens, turns, tool calls, retries and latency per run as the
[measurement section](../references/code-orchestration.md#measure-before-claiming)
describes; missing telemetry stays unknown. One run is one observation.
