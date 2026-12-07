"""Load the Homebase goldens into a deepeval EvaluationDataset.

    from evals.dataset import load_dataset
    rag = load_dataset(categories={"rag", "rag_unanswerable"})
"""
import json
from pathlib import Path

from deepeval.dataset import EvaluationDataset, Golden
from deepeval.test_case import ToolCall

EVALS_DIR = Path(__file__).parent
GOLDENS_FILE = EVALS_DIR / "datasets" / "goldens.json"
FIXTURE_DOCUMENTS = EVALS_DIR / "fixtures" / "documents"   # upload these for the eval user
FIXTURE_WORKSPACE = EVALS_DIR / "fixtures" / "workspace"   # point WORKSPACE_DIR here


def load_goldens(categories: set[str] | None = None) -> list[Golden]:
    rows = json.loads(GOLDENS_FILE.read_text(encoding="utf-8"))
    return [
        Golden(
            input=row["input"],
            expected_output=row["expected_output"],
            context=row["context"] or None,
            expected_tools=[ToolCall(name=n) for n in row["expected_tools"]],
            additional_metadata={
                "id": row["id"],
                "category": row["category"],
                "requires_approval": row.get("requires_approval", False),
            },
        )
        for row in rows
        if categories is None or row["category"] in categories
    ]


def load_dataset(categories: set[str] | None = None) -> EvaluationDataset:
    return EvaluationDataset(goldens=load_goldens(categories))
