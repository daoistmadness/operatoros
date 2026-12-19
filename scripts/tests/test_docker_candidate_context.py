import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "docker_candidate_context", ROOT / "scripts/docker-candidate-context.py"
)
context = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(context)
QUALIFICATION_SPEC = importlib.util.spec_from_file_location(
    "docker_candidate_qualification", ROOT / "scripts/docker-candidate-qualification.py"
)
qualification = importlib.util.module_from_spec(QUALIFICATION_SPEC)
QUALIFICATION_SPEC.loader.exec_module(qualification)

SHA = "a" * 40
TREE = "b" * 40
BASE = "c" * 40
BEFORE = "d" * 40


def build(event_name, event, *, sha=SHA, ref="refs/pull/12/merge", checkout=SHA, tree=TREE):
    return context.github_identity(
        event_name=event_name,
        event=event,
        github_sha=sha,
        github_ref=ref,
        repository="daoistmadness/operatoros",
        run_id="50270001",
        run_attempt="2",
        checked_out_sha=checkout,
        checked_out_tree_sha=tree,
    )


class DockerCandidateContextTests(unittest.TestCase):
    def test_external_context_file_leaves_qualification_output_root_available(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary).resolve()
            candidate_root = runner_temp / "operatoros-docker-candidate-test"
            context_path = runner_temp / "operatoros-docker-candidate-context-test.json"
            with patch.dict(
                os.environ,
                {
                    "GITHUB_ACTIONS": "true",
                    "RUNNER_ENVIRONMENT": "github-hosted",
                    "RUNNER_TEMP": str(runner_temp),
                },
            ):
                context.write_context(context_path, {"candidate": {}})
                self.assertFalse(candidate_root.exists())
                output, private_root = qualification.ensure_ci_root(candidate_root)

            self.assertEqual(output, candidate_root)
            self.assertTrue(output.is_dir())
            self.assertTrue(private_root.is_dir())

    def test_pull_request_records_merge_candidate_and_separate_head_and_base(self):
        value = build(
            "pull_request",
            {
                "number": 12,
                "pull_request": {
                    "number": 12,
                    "head": {"sha": BASE},
                    "base": {"sha": BEFORE},
                },
            },
        )

        self.assertEqual(value["mode"], "observation")
        self.assertIs(value["required_status_check"], False)
        self.assertEqual(value["artifact_purpose"], "qualification_only_not_a_production_release")
        self.assertEqual(value["candidate"]["kind"], "github_pull_request_integration_candidate")
        self.assertEqual(value["candidate"]["sha"], SHA)
        self.assertEqual(value["candidate"]["tree_sha"], TREE)
        self.assertEqual(value["candidate"]["pull_request_head_sha"], BASE)
        self.assertEqual(value["candidate"]["pull_request_base_sha"], BEFORE)

    def test_merge_group_must_match_checked_out_integration_candidate(self):
        value = build(
            "merge_group",
            {"merge_group": {"head_sha": SHA, "base_sha": BASE}},
            ref="refs/heads/main",
        )
        self.assertEqual(value["candidate"]["kind"], "github_merge_group_candidate")
        self.assertEqual(value["candidate"]["merge_group_base_sha"], BASE)

        with self.assertRaisesRegex(ValueError, "merge-group head"):
            build(
                "merge_group",
                {"merge_group": {"head_sha": BASE, "base_sha": BEFORE}},
                ref="refs/heads/main",
            )

    def test_protected_main_push_must_match_after_sha(self):
        value = build(
            "push",
            {"before": BEFORE, "after": SHA},
            ref="refs/heads/main",
        )
        self.assertEqual(value["candidate"]["kind"], "protected_main_commit")
        self.assertEqual(value["candidate"]["push_before_sha"], BEFORE)

        with self.assertRaisesRegex(ValueError, "push.after"):
            build("push", {"before": BEFORE, "after": BASE}, ref="refs/heads/main")
        with self.assertRaisesRegex(ValueError, "limited to protected main"):
            build("push", {"before": BEFORE, "after": SHA}, ref="refs/heads/develop")

    def test_scheduled_qualification_is_limited_to_protected_main(self):
        value = build("schedule", {}, ref="refs/heads/main")
        self.assertEqual(value["event_name"], "schedule")
        self.assertEqual(value["candidate"]["kind"], "protected_main_commit")
        self.assertEqual(value["candidate"]["sha"], SHA)

        with self.assertRaisesRegex(ValueError, "scheduled Docker qualification is limited"):
            build("schedule", {}, ref="refs/heads/develop")

    def test_manual_and_reusable_workflows_record_exact_selected_revision(self):
        for event_name in ("workflow_dispatch", "workflow_call"):
            with self.subTest(event_name=event_name):
                value = build(
                    event_name,
                    {},
                    ref="refs/heads/main",
                )
                self.assertEqual(value["candidate"]["kind"], "explicit_workflow_revision")
                self.assertEqual(value["candidate"]["sha"], SHA)

    def test_checkout_must_match_expected_candidate_sha(self):
        with self.assertRaisesRegex(ValueError, "does not match GITHUB_SHA"):
            build("workflow_dispatch", {}, checkout=BASE)

    def test_missing_or_malformed_event_identity_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "missing head or base"):
            build("pull_request", {"number": 12, "pull_request": {"number": 12}})
        with self.assertRaisesRegex(ValueError, "full 40-character Git SHA"):
            build("merge_group", {"merge_group": {"head_sha": "short", "base_sha": BASE}}, ref="refs/heads/main")

    def test_consumer_rejects_any_context_difference(self):
        candidate = build("workflow_call", {}, ref="refs/heads/main")
        consumer = build("workflow_call", {}, ref="refs/heads/main")
        context.verify_context(candidate, consumer)

        consumer["candidate"]["tree_sha"] = BASE
        with self.assertRaisesRegex(ValueError, "does not match"):
            context.verify_context(candidate, consumer)


if __name__ == "__main__":
    unittest.main()
