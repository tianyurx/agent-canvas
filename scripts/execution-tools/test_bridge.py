"""Synthetic conformance checks. No live model, private data or telemetry destination."""
import socket
import unittest
from unittest.mock import patch, create_autospec

from pydantic import ValidationError

from bridge import Metrics, Plan, Case, publish, evaluate, workflow


@patch.object(socket.socket, "connect", side_effect=OSError("offline"))
class Adapters(unittest.TestCase):
    def test_deterministic_checks(self, _):
        for text, score in [("a.+b", 100), ("aaxb", 50), ("wrong", 0)]:
            data = Case(format="canvas.checks.v1", sample=text, checks=[
                {"type": "contains", "value": "a.+b"}, {"type": "not-contains", "value": "wrong"}])
            self.assertEqual(evaluate(data), {"score": score, "passed": score == 100})
        with self.assertRaises(ValidationError):
            Case(format="canvas.checks.v1", sample="A", checks=[{"type": "python", "value": "x"}])

    def test_adk_join(self, _):
        rows = [{"id": f"p{i}", "instruction": "Draft a heading", "acceptance": "One sentence", "after": deps}
                for i, deps in enumerate([[], ["p1"], ["p1"], ["p2", "p3"]], 1)]
        graph = workflow(Plan(format="canvas.adk.v1", steps=rows))
        self.assertEqual(len(graph.edges), 4)
        rows[0]["after"] = ["p4"]
        with self.assertRaises(ValueError):
            workflow(Plan(format="canvas.adk.v1", steps=rows))
        rows[0].update(after=[], instruction="{secret}")
        with self.assertRaises(ValueError):
            workflow(Plan(format="canvas.adk.v1", steps=rows))

    def test_langfuse_projection(self, _):
        from langfuse import Langfuse
        client = create_autospec(Langfuse, instance=True)
        fields = dict(format="canvas.metrics.v1", score=0, passed=0, calls=1, repairs=0,
                      tokens=None, estimate=None, usd=None, ms=21,
                      steps=[dict(role="worker", round=0, elapsed=21, decision="pass", score=100)])
        for change in [dict(prompt="secret"), dict(score=140), dict(usd=float("inf")),
                       dict(steps=[dict(fields["steps"][0], title="secret")])]:
            with self.assertRaises(ValidationError):
                Metrics.model_validate({**fields, **change})
        client.start_as_current_observation.assert_not_called()
        publish(Metrics(**fields), client)
        self.assertEqual(client.start_as_current_observation.call_args.kwargs["metadata"], fields)
        client.create_score.assert_called_once()
        client.flush.assert_called_once()


if __name__ == "__main__":
    unittest.main()
