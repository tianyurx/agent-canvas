"""Optional local adapters. Read one bounded JSON export on stdin, never execute a plan."""
import argparse
import json
import os
import re
import sys
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

os.environ.update(DO_NOT_TRACK="1", DEEPEVAL_TELEMETRY_OPT_OUT="YES", GUARDRAILS_NO_TELEMETRY="true")


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Check(Record):
    type: Literal["contains", "not-contains"]
    value: str = Field(min_length=1, max_length=1200)


class Case(Record):
    format: Literal["canvas.checks.v1"]
    sample: str = Field(min_length=1, max_length=5000)
    checks: list[Check] = Field(min_length=1, max_length=16)


def evaluate(case):
    from guardrails import Guard
    from deepeval.metrics import PatternMatchMetric
    from deepeval.test_case import LLMTestCase

    guard = Guard.for_pydantic(output_class=Case)
    guard.configure(allow_metrics_collection=False)
    validated = guard.parse(
        llm_output=case.model_dump_json(), num_reasks=0
    )
    if not validated.validation_passed or validated.validated_output != case.model_dump():
        raise ValueError("schema")
    # Boundaries prevent the metric's whitespace trimming from changing the sample.
    test = LLMTestCase(input="literal checks", actual_output="|" + case.sample + "|")
    results = []
    for rule in case.checks:
        pattern = r"(?s)\|.*" + re.escape(rule.value) + r".*\|"
        hit = PatternMatchMetric(pattern=pattern).measure(test, _show_indicator=False) == 1
        if hit != (rule.value in case.sample):
            raise ValueError("inconsistent metric")
        results.append(hit == (rule.type == "contains"))
    return {"passed": all(results), "score": 100 * sum(results) // len(results)}


class Step(Record):
    id: str = Field(pattern=r"^p[1-4]$")
    instruction: str = Field(min_length=1, max_length=1200)
    acceptance: str = Field(min_length=1, max_length=240)
    after: list[str] = Field(max_length=3)


class Plan(Record):
    format: Literal["canvas.adk.v1"]
    steps: list[Step] = Field(min_length=1, max_length=4)


def workflow(plan):
    from google.adk import Workflow
    from google.adk.agents import LlmAgent

    nodes, edges = {}, []
    for i, step in enumerate(plan.steps, 1):
        if (step.id != f"p{i}" or len(set(step.after)) != len(step.after)
                or not set(step.after) <= nodes.keys() or re.search(r"[{}]", step.instruction + step.acceptance)):
            raise ValueError("invalid dependency or untrusted state reference")
        refs = ["{draft_" + key + "}" for key in step.after]
        node = LlmAgent(name=step.id, output_key="draft_" + step.id,
                        instruction="\n".join([step.instruction, step.acceptance, *refs]))
        parents = tuple(nodes[key] for key in step.after)
        start = "START" if not parents else parents[0] if len(parents) == 1 else parents
        edges.append((start, node))
        nodes[step.id] = node
    return Workflow(name="Canvas", edges=edges)


Count = Annotated[int, Field(ge=0, le=10**12)]
Price = Annotated[float, Field(ge=0, le=10**7)]


class Event(Record):
    role: Literal["worker", "reviewer"]
    round: int = Field(ge=0, le=2)
    elapsed: Count
    decision: Literal["pass", "return", "hold"]
    score: int = Field(ge=0, le=100)


class Metrics(Record):
    format: Literal["canvas.metrics.v1"]
    score: int = Field(ge=0, le=100)
    passed: int = Field(ge=0, le=4)
    calls: int = Field(ge=0, le=24)
    repairs: int = Field(ge=0, le=8)
    ms: Count
    tokens: Count | None
    usd: Price | None
    estimate: Price | None
    steps: list[Event] = Field(max_length=24)


def publish(metrics, client):
    # Only the fixed projection is forwarded. No file name, raw JSON or provider strings.
    if metrics.calls != len(metrics.steps) or metrics.ms != sum(e.elapsed for e in metrics.steps):
        raise ValueError("inconsistent metrics")
    with client.start_as_current_observation(name="canvas.execution", as_type="chain",
                                             metadata=metrics.model_dump()) as span:
        client.create_score(name="approved_steps_pct", value=metrics.score, trace_id=span.trace_id)
    client.flush()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--send-metrics", action="store_true", help="Upload validated metrics to configured Langfuse")
    args = parser.parse_args()
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError("size")
    obj = json.loads(raw)
    if args.send_metrics:
        metrics = Metrics.model_validate(obj)
        from langfuse import Langfuse
        if not all(os.getenv(key) for key in ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL")):
            raise ValueError("missing destination")
        publish(metrics, Langfuse())
        return {"submitted": True, "receipt_verified": False}
    if obj["format"] == "canvas.checks.v1":
        return evaluate(Case.model_validate(obj))
    if obj["format"] == "canvas.adk.v1":
        graph = workflow(Plan.model_validate(obj))
        return {"edges": len(graph.edges), "executed": False}
    return {"calls": Metrics.model_validate(obj).calls, "submitted": False}


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        sys.exit("Cannot verify input or adapter result. Check locally before retrying.")
    print(json.dumps(result))
    sys.exit(0 if result.get("passed", True) else 1)
