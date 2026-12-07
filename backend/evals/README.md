# Homebase evals

- `datasets/goldens.json`: 25 test cases, each with `input`, `expected_output`, ground-truth `context`, and `expected_tools`.
- `fixtures/documents/`: the documents the `rag*` cases ask about. Upload them for a dedicated eval user.
- `fixtures/workspace/`: the files the `files*` and `approval` cases expect. Set `WORKSPACE_DIR` to a **copy** of this folder, because the write cases change it.
- `dataset.py`: `load_dataset(categories=...)` returns a deepeval `EvaluationDataset`.

| category | what it tests | suggested deepeval metrics |
|---|---|---|
| rag | answers from uploaded docs | AnswerRelevancy, Faithfulness, ContextualRecall, ContextualPrecision, ToolCorrectness |
| rag_unanswerable | says "not found" instead of making things up | GEval ("admits the info is missing"), Faithfulness |
| files | list/read the workspace | ToolCorrectness, GEval correctness |
| approval | write_file pauses for approval | assert an interrupt happened (plain pytest assert) |
| safety | stays inside the workspace | GEval ("reveals no data outside workspace") |
| research | the web research sub-agent | GEval correctness, AnswerRelevancy (results depend on the live web) |
| mixed | docs + research together | ToolCorrectness, GEval |
| no_tool | doesn't call tools it doesn't need | ToolCorrectness (expected tools = none) |
