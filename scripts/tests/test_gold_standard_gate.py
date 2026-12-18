from __future__ import annotations

import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / ".github/scripts/gold-standard-gate.py"
SPEC = importlib.util.spec_from_file_location("gold_standard_gate", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class GoldStandardGateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.candidate_sha = "a" * 40
        self.source_sha = "b" * 40
        self.base_sha = "c" * 40
        self.tree_sha = "d" * 40
        self.evidence = {
            "candidate": {
                "event": "pull_request",
                "revision": self.candidate_sha,
                "source_revision": self.source_sha,
                "base_revision": self.base_sha,
                "base_ref": "main",
                "current_base_revision": self.base_sha,
                "tree_sha": self.tree_sha,
                "run_id": "42",
                "run_attempt": "2",
            },
            "checks": {
                name: {"state": "success", "revision": self.candidate_sha}
                for name in gate.WORKFLOW_CHECKS
            },
        }
        self.evidence["checks"][gate.CODEQL_CHECK_NAME] = {
            "name": gate.CODEQL_CHECK_NAME,
            "app_id": gate.CODEQL_APP_ID,
            "head_sha": self.source_sha,
            "state": "completed",
            "conclusion": "success",
            "check_run_id": 123,
            "url": "https://github.com/daoistmadness/operatoros/runs/123",
        }
        self.evidence["docker_artifact_identity"] = {
            "source_sha": self.candidate_sha,
            "tree_sha": self.tree_sha,
            "run_id": "42",
            "run_attempt": "2",
            "archive_sha256": "f" * 64,
            "consumer_source_sha": self.candidate_sha,
            "consumer_tree_sha": self.tree_sha,
            "consumer_archive_sha256": "f" * 64,
        }

    def result(self) -> dict:
        return gate.evaluate(self.evidence)

    def test_all_exact_revision_checks_pass(self) -> None:
        result = self.result()
        self.assertEqual(result["decision"], "ELIGIBLE_OBSERVED")
        self.assertEqual(result["failures"], [])

    def test_each_required_workflow_failure_cancellation_skip_or_missing_blocks(self) -> None:
        for name in gate.WORKFLOW_CHECKS:
            for state in ("failure", "cancelled", "skipped", "missing", "pending"):
                with self.subTest(check=name, state=state):
                    self.evidence["checks"][name] = {
                        "state": state,
                        "revision": self.candidate_sha,
                    }
                    self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")
                    self.evidence["checks"][name] = {
                        "state": "success",
                        "revision": self.candidate_sha,
                    }

    def test_missing_workflow_check_evidence_blocks(self) -> None:
        for name in gate.WORKFLOW_CHECKS:
            with self.subTest(check=name):
                del self.evidence["checks"][name]
                self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")
                self.evidence["checks"][name] = {
                    "state": "success",
                    "revision": self.candidate_sha,
                }

    def test_workflow_check_from_another_candidate_blocks(self) -> None:
        self.evidence["checks"]["api"]["revision"] = "e" * 40
        result = self.result()
        self.assertEqual(result["decision"], "BLOCKED_OBSERVED")
        self.assertIn("different candidate revision", result["failures"][0]["reason"])

    def test_docker_artifact_identity_is_required_for_successful_qualification(self) -> None:
        self.evidence.pop("docker_artifact_identity")
        result = self.result()
        self.assertEqual(result["decision"], "BLOCKED_OBSERVED")
        self.assertIn("Docker artifact identity", {failure["check"] for failure in result["failures"]})

    def test_docker_artifact_and_consumer_must_match_candidate_tree_run_and_digest(self) -> None:
        artifact = self.evidence["docker_artifact_identity"]
        for field, value in (
            ("source_sha", "e" * 40),
            ("tree_sha", "e" * 40),
            ("run_id", "43"),
            ("run_attempt", "1"),
            ("archive_sha256", "not-a-digest"),
            ("consumer_source_sha", "e" * 40),
            ("consumer_tree_sha", "e" * 40),
            ("consumer_archive_sha256", "e" * 64),
        ):
            with self.subTest(field=field):
                original = artifact[field]
                artifact[field] = value
                self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")
                artifact[field] = original

    def test_candidate_based_on_stale_or_unverified_base_blocks(self) -> None:
        self.evidence["candidate"]["current_base_revision"] = "e" * 40
        result = self.result()
        self.assertEqual(result["decision"], "BLOCKED_OBSERVED")
        self.assertIn("stale", result["failures"][0]["reason"])

    def test_codeql_failure_cancellation_pending_and_missing_block(self) -> None:
        for state, conclusion in (
            ("completed", "failure"),
            ("completed", "cancelled"),
            ("in_progress", None),
            ("missing", None),
            ("api_error", None),
        ):
            with self.subTest(state=state, conclusion=conclusion):
                self.evidence["checks"][gate.CODEQL_CHECK_NAME].update(
                    state=state, conclusion=conclusion
                )
                self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")

    def test_codeql_wrong_app_name_or_source_revision_blocks(self) -> None:
        codeql = self.evidence["checks"][gate.CODEQL_CHECK_NAME]
        for field, value in (
            ("app_id", gate.CODEQL_APP_ID + 1),
            ("name", "Untrusted CodeQL"),
            ("head_sha", "e" * 40),
        ):
            with self.subTest(field=field):
                original = codeql[field]
                codeql[field] = value
                self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")
                codeql[field] = original

    def test_newer_pending_codeql_run_is_not_hidden_by_an_older_success(self) -> None:
        runs = [
            {"id": 1, "started_at": "2026-12-18T10:00:00Z", "status": "completed", "conclusion": "success"},
            {"id": 2, "started_at": "2026-12-18T10:05:00Z", "status": "in_progress", "conclusion": None},
        ]
        self.assertEqual(gate.newest_check(runs)["id"], 2)

    def protected_main_codeql_evidence(self) -> dict:
        self.evidence["candidate"]["event"] = "push"
        self.evidence["candidate"]["source_revision"] = self.candidate_sha
        return {
            "name": gate.CODEQL_CHECK_NAME,
            "evidence_type": "github_managed_codeql_analysis_jobs",
            "app_id": gate.GITHUB_ACTIONS_APP_ID,
            "head_sha": self.candidate_sha,
            "state": "completed",
            "conclusion": "success",
            "check_suite_id": 456,
            "analysis_jobs": [
                {
                    "name": name,
                    "app_id": gate.GITHUB_ACTIONS_APP_ID,
                    "head_sha": self.candidate_sha,
                    "check_suite_id": 456,
                    "state": "completed",
                    "conclusion": "success",
                    "check_run_id": index,
                    "url": f"https://github.com/daoistmadness/operatoros/actions/runs/42/job/{index}",
                }
                for index, name in enumerate(gate.CODEQL_ANALYSIS_JOB_NAMES, start=1)
            ],
        }

    def test_protected_main_accepts_exact_codeql_analysis_jobs(self) -> None:
        self.evidence["checks"][gate.CODEQL_CHECK_NAME] = self.protected_main_codeql_evidence()
        self.assertEqual(self.result()["decision"], "ELIGIBLE_OBSERVED")

    def test_protected_main_reads_codeql_jobs_from_one_exact_actions_suite(self) -> None:
        runs = [
            {
                "id": index,
                "name": name,
                "app": {"id": gate.GITHUB_ACTIONS_APP_ID},
                "head_sha": self.candidate_sha,
                "check_suite": {"id": 456},
                "status": "completed",
                "conclusion": "success",
                "started_at": "2026-12-18T12:40:00Z",
                "html_url": f"https://github.com/daoistmadness/operatoros/actions/runs/42/job/{index}",
            }
            for index, name in enumerate(gate.CODEQL_ANALYSIS_JOB_NAMES, start=1)
        ]
        with patch.object(gate, "github_check_runs", side_effect=[[], runs]) as check_runs:
            evidence = gate.wait_for_codeql(
                api_url="https://api.github.com",
                repository="daoistmadness/operatoros",
                source_sha=self.candidate_sha,
                token="test-token",
                event_name="push",
                timeout_seconds=1,
            )
        self.assertTrue(gate.valid_protected_main_codeql_evidence(evidence, self.candidate_sha))
        self.assertEqual(check_runs.call_count, 2)
        self.assertEqual(evidence["check_suite_id"], 456)

    def test_protected_main_blocks_missing_or_failed_codeql_analysis_jobs(self) -> None:
        mutations = (
            ("missing job", lambda codeql: codeql["analysis_jobs"].pop()),
            ("failed", lambda codeql: codeql["analysis_jobs"][0].update(conclusion="failure")),
            ("cancelled", lambda codeql: codeql["analysis_jobs"][0].update(conclusion="cancelled")),
            ("skipped", lambda codeql: codeql["analysis_jobs"][0].update(conclusion="skipped")),
            ("stale revision", lambda codeql: codeql["analysis_jobs"][0].update(head_sha="e" * 40)),
            ("wrong app", lambda codeql: codeql["analysis_jobs"][0].update(app_id=gate.CODEQL_APP_ID)),
            ("different suite", lambda codeql: codeql["analysis_jobs"][0].update(check_suite_id=789)),
            ("wrong aggregate suite", lambda codeql: codeql.update(check_suite_id=789)),
        )
        for mutation_name, mutate in mutations:
            with self.subTest(mutation=mutation_name):
                codeql = self.protected_main_codeql_evidence()
                self.evidence["checks"][gate.CODEQL_CHECK_NAME] = codeql
                mutate(codeql)
                self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")

    def test_pull_request_cannot_use_protected_main_codeql_evidence(self) -> None:
        self.evidence["checks"][gate.CODEQL_CHECK_NAME] = self.protected_main_codeql_evidence()
        self.evidence["candidate"]["event"] = "pull_request"
        self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")

    def test_documentation_only_evidence_allows_explicit_docker_and_codeql_inapplicability(self) -> None:
        non_runtime = gate.make_non_runtime_evidence(
            base_sha=self.base_sha,
            candidate_sha=self.candidate_sha,
            tree_sha=self.tree_sha,
            paths=["docs/guides/testing.md", "CHANGELOG.md"],
        )
        self.evidence["non_runtime_evidence"] = non_runtime
        for name in (
            "Docker Compose release candidate qualification",
            "Isolated Docker candidate consumer",
        ):
            self.evidence["checks"][name] = {
                "state": "not_applicable",
                "revision": self.candidate_sha,
                "evidence": non_runtime,
            }
        self.evidence["checks"][gate.CODEQL_CHECK_NAME] = {
            "name": gate.CODEQL_CHECK_NAME,
            "app_id": gate.CODEQL_APP_ID,
            "head_sha": self.source_sha,
            "state": "not_applicable",
            "evidence": non_runtime,
        }
        self.assertEqual(self.result()["decision"], "ELIGIBLE_OBSERVED")

    def test_inapplicability_requires_exact_path_digest_and_candidate_identity(self) -> None:
        non_runtime = gate.make_non_runtime_evidence(
            base_sha=self.base_sha,
            candidate_sha=self.candidate_sha,
            tree_sha=self.tree_sha,
            paths=["docs/guides/testing.md"],
        )
        self.evidence["non_runtime_evidence"] = non_runtime
        self.evidence["checks"]["Docker Compose release candidate qualification"] = {
            "state": "not_applicable",
            "revision": self.candidate_sha,
            "evidence": {**non_runtime, "candidate_sha": "e" * 40},
        }
        self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")

    def test_unknown_or_non_documentation_paths_remain_docker_applicable(self) -> None:
        for paths in (
            [],
            ["docs/guides/testing.md", "apps/api/src/app.ts"],
            [".github/workflows/ci.yml"],
            ["docs/architecture/schema.sql"],
        ):
            with self.subTest(paths=paths):
                self.assertIsNone(
                    gate.make_non_runtime_evidence(
                        base_sha=self.base_sha,
                        candidate_sha=self.candidate_sha,
                        tree_sha=self.tree_sha,
                        paths=paths,
                    )
                )

    def test_documentation_exception_requires_verified_utf8_markdown(self) -> None:
        root = SCRIPT.parents[2]
        revision = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=root,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()
        self.assertTrue(gate.markdown_content_is_text(revision, revision, ["README.md"]))
        self.assertIsNone(
            gate.make_non_runtime_evidence(
                base_sha=self.base_sha,
                candidate_sha=self.candidate_sha,
                tree_sha=self.tree_sha,
                paths=["docs/guides/testing.md"],
                utf8_markdown=False,
            )
        )

    def test_invalid_candidate_identity_blocks(self) -> None:
        self.evidence["candidate"]["revision"] = "not-a-sha"
        self.assertEqual(self.result()["decision"], "BLOCKED_OBSERVED")


if __name__ == "__main__":
    unittest.main()
