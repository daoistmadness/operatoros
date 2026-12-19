from __future__ import annotations

import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "docker_candidate_scheduled_scan", ROOT / "scripts/docker-candidate-scheduled-scan.py"
)
scheduled = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(scheduled)

SHA = "a" * 40
TREE = "b" * 40


def run(run_id: int, *, conclusion: str = "success"):
    return {
        "id": run_id,
        "run_number": run_id,
        "run_attempt": 1,
        "event": "push",
        "head_branch": "main",
        "head_sha": SHA,
        "status": "completed",
        "conclusion": conclusion,
    }


class ScheduledCandidateSelectionTests(unittest.TestCase):
    def test_selects_the_newest_run_for_the_exact_main_sha(self):
        selected = scheduled.exact_main_runs([
            run(10),
            run(12) | {"head_sha": "c" * 40},
            run(13) | {"event": "schedule"},
        ], SHA)[0]

        self.assertEqual(selected["id"], 13)
        self.assertEqual(selected["event"], "schedule")

    def test_selects_a_newer_weekly_schedule_candidate_for_unchanged_main(self):
        selected = scheduled.exact_main_runs([
            run(10),
            run(12) | {"event": "schedule"},
        ], SHA)[0]

        self.assertEqual(selected["id"], 12)
        self.assertEqual(selected["event"], "schedule")

    def test_requires_qualification_consumer_and_aggregate_jobs_to_pass(self):
        jobs = [{"name": name, "status": "completed", "conclusion": "success"} for name in scheduled.REQUIRED_JOBS["push"]]
        scheduled.verify_required_jobs(jobs)

        with self.assertRaisesRegex(ValueError, "did not pass"):
            scheduled.verify_required_jobs(jobs[:-1] + [{"name": jobs[-1]["name"], "status": "completed", "conclusion": "skipped"}])

        with self.assertRaisesRegex(ValueError, "missing required"):
            scheduled.verify_required_jobs(jobs[:-1])

    def test_weekly_candidate_requires_full_release_and_runtime_jobs(self):
        jobs = [{"name": name, "status": "completed", "conclusion": "success"} for name in scheduled.REQUIRED_JOBS["schedule"]]
        scheduled.verify_required_jobs(jobs, "schedule")

        with self.assertRaisesRegex(ValueError, "missing required"):
            scheduled.verify_required_jobs(jobs[:-1], "schedule")

    def test_daily_scheduled_scan_is_not_mistaken_for_a_candidate_run(self):
        self.assertTrue(scheduled.is_daily_scan_run([
            {"name": scheduled.DAILY_SCAN_JOB, "status": "completed", "conclusion": "failure"},
        ]))
        self.assertFalse(scheduled.is_daily_scan_run([
            {"name": scheduled.DAILY_SCAN_JOB, "status": "completed", "conclusion": "skipped"},
        ]))

    def test_selects_an_attempt_bound_artifact(self):
        selected_run = run(502, conclusion="success") | {"run_number": 77, "run_attempt": 2}
        artifact_name = f"operatoros-docker-candidate-{SHA}-502-2"
        with patch.object(scheduled, "list_items", side_effect=[
            [selected_run],
            [{"name": name, "status": "completed", "conclusion": "success"} for name in scheduled.REQUIRED_JOBS["push"]],
            [{"id": 91, "name": artifact_name, "expired": False, "size_in_bytes": 1024}],
        ]):
            selected = scheduled.select_candidate(
                "daoistmadness/operatoros", SHA, "read-only-token", "https://api.github.com"
            )

        self.assertEqual(selected["run_id"], 502)
        self.assertEqual(selected["run_attempt"], 2)
        self.assertEqual(selected["event"], "push")
        self.assertEqual(selected["artifact_id"], 91)
        self.assertEqual(selected["artifact_name"], artifact_name)

    def test_selection_exports_the_exact_artifact_id_for_download(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "github-output"
            selection = {
                "run_id": 502,
                "run_attempt": 2,
                "artifact_id": 91,
                "artifact_name": "operatoros-docker-candidate-name",
            }
            with patch.object(scheduled, "select_candidate", return_value=selection), patch.dict(
                "os.environ",
                {"GITHUB_TOKEN": "read-only-token", "GITHUB_OUTPUT": str(output)},
            ), patch("sys.stdout", new_callable=io.StringIO):
                self.assertEqual(scheduled.command_main([
                    "select", "--repository", "daoistmadness/operatoros",
                    "--source-sha", SHA, "--output", str(Path(temporary) / "selection.json"),
                ]), 0)

            self.assertIn("artifact_id=91\n", output.read_text(encoding="utf-8"))

    def test_selects_weekly_artifact_after_skipping_daily_schedule_run(self):
        weekly_run = run(502) | {"event": "schedule"}
        daily_run = run(503) | {"event": "schedule"}
        artifact_name = f"operatoros-docker-candidate-{SHA}-502-1"
        with patch.object(scheduled, "list_items", side_effect=[
            [daily_run, weekly_run],
            [{"name": scheduled.DAILY_SCAN_JOB, "status": "completed", "conclusion": "success"}],
            [{"name": name, "status": "completed", "conclusion": "success"} for name in scheduled.REQUIRED_JOBS["schedule"]],
            [{"id": 91, "name": artifact_name, "expired": False, "size_in_bytes": 1024}],
        ]):
            selected = scheduled.select_candidate(
                "daoistmadness/operatoros", SHA, "read-only-token", "https://api.github.com"
            )

        self.assertEqual(selected["run_id"], 502)
        self.assertEqual(selected["event"], "schedule")

    def test_failed_newer_candidate_blocks_fallback_to_an_older_artifact(self):
        jobs = [{"name": name, "status": "completed", "conclusion": "success"} for name in scheduled.REQUIRED_JOBS["push"]]
        with patch.object(scheduled, "list_items", side_effect=[
            [run(503, conclusion="failure"), run(502)],
            jobs,
        ]):
            with self.assertRaisesRegex(ValueError, "not successfully completed"):
                scheduled.select_candidate(
                    "daoistmadness/operatoros", SHA, "read-only-token", "https://api.github.com"
                )

    def test_rejects_downloaded_candidate_from_another_attempt_or_tree(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            selection_path = root / "selection.json"
            artifact_dir = root / "artifact"
            artifact_dir.mkdir()
            selection_path.write_text(json.dumps({
                "repository": "daoistmadness/operatoros",
                "source_sha": SHA,
                "event": "push",
                "run_id": 502,
                "run_attempt": 2,
                "artifact_id": 91,
                "artifact_name": f"operatoros-docker-candidate-{SHA}-502-2",
            }), encoding="utf-8")
            (artifact_dir / "qualification-context.json").write_text(json.dumps({
                "schema_version": 1,
                "mode": "observation",
                "required_status_check": False,
                "artifact_purpose": "qualification_only_not_a_production_release",
                "event_name": "push",
                "repository": "daoistmadness/operatoros",
                "run_id": 502,
                "run_attempt": 1,
                "candidate": {
                    "kind": "protected_main_commit",
                    "sha": SHA,
                    "tree_sha": TREE,
                    "ref": "refs/heads/main",
                },
            }), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "stale or belongs to a different run"):
                scheduled.verify_download(
                    selection_path, artifact_dir, SHA, TREE, "daoistmadness/operatoros"
                )

    def test_downloaded_candidate_event_must_match_the_selected_run(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            artifact_dir = root / "artifact"
            artifact_dir.mkdir()
            selection_path = root / "selection.json"
            selection_path.write_text(json.dumps({
                "repository": "daoistmadness/operatoros",
                "source_sha": SHA,
                "event": "schedule",
                "run_id": 502,
                "run_attempt": 2,
                "artifact_id": 91,
                "artifact_name": f"operatoros-docker-candidate-{SHA}-502-2",
            }), encoding="utf-8")
            (artifact_dir / "qualification-context.json").write_text(json.dumps({
                "schema_version": 1,
                "mode": "observation",
                "required_status_check": False,
                "artifact_purpose": "qualification_only_not_a_production_release",
                "event_name": "push",
                "repository": "daoistmadness/operatoros",
                "run_id": 502,
                "run_attempt": 2,
                "candidate": {
                    "kind": "protected_main_commit",
                    "sha": SHA,
                    "tree_sha": TREE,
                    "ref": "refs/heads/main",
                },
            }), encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "stale or belongs to a different run"):
                scheduled.verify_download(
                    selection_path, artifact_dir, SHA, TREE, "daoistmadness/operatoros"
                )

    def test_verifies_candidate_files_at_the_downloaded_artifact_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            artifact_dir = root / "artifact"
            artifact_dir.mkdir()
            selection_path = root / "selection.json"
            selection_path.write_text(json.dumps({
                "repository": "daoistmadness/operatoros",
                "source_sha": SHA,
                "event": "push",
                "run_id": 502,
                "run_attempt": 2,
                "artifact_id": 91,
                "artifact_name": f"operatoros-docker-candidate-{SHA}-502-2",
            }), encoding="utf-8")
            (artifact_dir / "qualification-context.json").write_text(json.dumps({
                "schema_version": 1,
                "mode": "observation",
                "required_status_check": False,
                "artifact_purpose": "qualification_only_not_a_production_release",
                "event_name": "push",
                "repository": "daoistmadness/operatoros",
                "run_id": 502,
                "run_attempt": 2,
                "candidate": {
                    "kind": "protected_main_commit",
                    "sha": SHA,
                    "tree_sha": TREE,
                    "ref": "refs/heads/main",
                },
            }), encoding="utf-8")
            archive = artifact_dir / "operatoros-docker-candidate.tar"
            archive.touch()
            archive_evidence = (
                {"docker-images.tar"},
                {
                    "source_commit": SHA,
                    "api_image": {"config_digest": "api-digest"},
                    "caddy_image": {"config_digest": "caddy-digest"},
                },
                "archive-digest",
            )

            with patch.object(scheduled.release, "verify_archive", return_value=archive_evidence):
                verified = scheduled.verify_download(
                    selection_path, artifact_dir, SHA, TREE, "daoistmadness/operatoros"
                )

            self.assertEqual(verified["archive_sha256"], "archive-digest")
            self.assertEqual(verified["api_config_digest"], "api-digest")
            self.assertEqual(verified["caddy_config_digest"], "caddy-digest")

    def test_workflow_keeps_scanning_observation_only_and_limits_read_permissions(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        scheduled_job = workflow.split("  scheduled-container-scan:\n", 1)[1].split(
            "\n\n  docker-candidate-attestation:", 1
        )[0]
        candidate_job = workflow.split("  docker-candidate-qualification:\n", 1)[1].split(
            "\n\n  docker-candidate-consumer:", 1
        )[0]
        self.assertIn('cron: "17 3 * * *"', workflow)
        self.assertIn('cron: "17 4 * * 3"', workflow)
        self.assertIn("needs.preflight.result == 'skipped'", candidate_job)
        self.assertIn("needs.release.result == 'success'", candidate_job)
        self.assertIn("inputs.container_security_scan == true", scheduled_job)
        self.assertIn("actions: read", scheduled_job)
        self.assertIn("contents: read", scheduled_job)
        self.assertNotIn("secrets.", scheduled_job)
        self.assertNotIn("pull_request_target", scheduled_job)
        self.assertIn("run-id: ${{ steps.candidate.outputs.run_id }}", scheduled_job)
        self.assertIn("scripts/docker-candidate-release.py rescan", scheduled_job)
        self.assertIn(
            "CANDIDATE_DIR: ${{ runner.temp }}/operatoros-scheduled-container-candidate\n",
            scheduled_job,
        )
        self.assertIn(
            "${{ runner.temp }}/operatoros-scheduled-container-candidate/qualification-context.json",
            scheduled_job,
        )
        self.assertNotIn(
            "operatoros-scheduled-container-candidate/operatoros-docker-candidate-${{",
            scheduled_job,
        )
        self.assertIn("retention-days: 90", scheduled_job)

    def test_dependabot_uses_one_supported_automated_update_mechanism(self):
        configuration = (ROOT / ".github/dependabot.yml").read_text(encoding="utf-8")
        self.assertIn("package-ecosystem: bun", configuration)
        self.assertIn("package-ecosystem: docker", configuration)
        self.assertIn("directory: /deploy/docker", configuration)
        self.assertIn("package-ecosystem: github-actions", configuration)
        self.assertNotIn("open-pull-requests-limit: 0", configuration)


if __name__ == "__main__":
    unittest.main()
