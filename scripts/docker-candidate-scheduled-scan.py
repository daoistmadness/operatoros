#!/usr/bin/env python3
"""Select and verify the exact protected-main Docker artifact for scheduled rescanning."""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SHA = re.compile(r"^[0-9a-f]{40}$")
REPOSITORY = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
REQUIRED_JOBS = {
    "push": {
        "Docker Compose release candidate qualification",
        "Isolated Docker candidate consumer",
        "gold-standard",
    },
    "schedule": {
        "Full release validation",
        "Docker Compose release candidate qualification",
        "Isolated Docker candidate consumer",
    },
}
QUALIFIED_EVENTS = {"push", "schedule"}
DAILY_SCAN_JOB = "Daily protected-main container rescan"


def load_release_module() -> Any:
    spec = importlib.util.spec_from_file_location(
        "docker_candidate_release", ROOT / "scripts/docker-candidate-release.py"
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("Docker candidate verifier could not be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


release = load_release_module()


def api_get(url: str, token: str) -> tuple[dict[str, Any], str | None]:
    request = Request(url, headers={
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
    })
    try:
        with urlopen(request, timeout=30) as response:
            payload = json.loads(response.read())
            if not isinstance(payload, dict):
                raise ValueError("GitHub API returned an invalid JSON object")
            return payload, response.headers.get("Link")
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise ValueError("GitHub Actions candidate metadata could not be read") from error


def list_items(url: str, token: str, key: str, api_url: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    current: str | None = url
    while current is not None:
        payload, links = api_get(current, token)
        page = payload.get(key)
        if not isinstance(page, list) or any(not isinstance(item, dict) for item in page):
            raise ValueError(f"GitHub Actions response is missing {key}")
        items.extend(page)
        next_link = None
        if links:
            for part in links.split(","):
                match = re.match(r'\s*<([^>]+)>;\s*rel="next"', part)
                if match:
                    next_link = urljoin(api_url, match.group(1))
                    break
        current = next_link
    return items


def exact_main_runs(runs: list[dict[str, Any]], source_sha: str) -> list[dict[str, Any]]:
    matches = [
        run for run in runs
        if run.get("event") in QUALIFIED_EVENTS
        and run.get("head_branch") == "main"
        and run.get("head_sha") == source_sha
        and isinstance(run.get("run_number"), int)
        and not isinstance(run.get("run_number"), bool)
        and isinstance(run.get("id"), int)
        and not isinstance(run.get("id"), bool)
    ]
    if not matches:
        raise ValueError("no exact-main push or schedule run exists for the current protected-main commit")
    return sorted(matches, key=lambda item: (item["run_number"], item["id"]), reverse=True)


def is_daily_scan_run(jobs: list[dict[str, Any]]) -> bool:
    matching = [job for job in jobs if job.get("name") == DAILY_SCAN_JOB]
    if not matching:
        return False
    for job in matching:
        status = job.get("status")
        if status in {"queued", "in_progress"}:
            return True
        if status == "completed" and job.get("conclusion") != "skipped":
            return True
        if status != "completed":
            raise ValueError("daily scheduled scan job has an unknown status")
    return False


def verify_required_jobs(jobs: list[dict[str, Any]], event: str = "push") -> None:
    required = REQUIRED_JOBS.get(event)
    if required is None:
        raise ValueError("exact-main Docker candidate event is not supported")
    completed: dict[str, list[dict[str, Any]]] = {}
    for job in jobs:
        name = job.get("name")
        if isinstance(name, str):
            completed.setdefault(name, []).append(job)
    missing = required - completed.keys()
    if missing:
        raise ValueError("exact-main CI run is missing required Docker candidate jobs")
    for name in required:
        matching = completed[name]
        if len(matching) != 1 or matching[0].get("status") != "completed" or matching[0].get("conclusion") != "success":
            raise ValueError(f"exact-main CI job did not pass: {name}")


def select_candidate(repository: str, source_sha: str, token: str, api_url: str) -> dict[str, Any]:
    if not REPOSITORY.fullmatch(repository) or not SHA.fullmatch(source_sha):
        raise ValueError("repository or source SHA has an invalid format")
    if not token:
        raise ValueError("GitHub Actions read token is required")
    base = f"{api_url.rstrip('/')}/repos/{repository}"
    runs = list_items(
        f"{base}/actions/workflows/ci.yml/runs?branch=main&per_page=100",
        token, "workflow_runs", api_url,
    )
    run = None
    for candidate_run in exact_main_runs(runs, source_sha):
        run_id = candidate_run["id"]
        attempt = candidate_run.get("run_attempt")
        if not isinstance(attempt, int) or isinstance(attempt, bool) or attempt < 1:
            raise ValueError("the exact-main CI run attempt is missing")
        jobs = list_items(
            f"{base}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100",
            token, "jobs", api_url,
        )
        if candidate_run.get("event") == "schedule" and is_daily_scan_run(jobs):
            continue
        if candidate_run.get("status") != "completed" or candidate_run.get("conclusion") != "success":
            raise ValueError("the newest exact-main Docker qualification run is not successfully completed")
        verify_required_jobs(jobs, candidate_run["event"])
        run = candidate_run
        break
    if run is None:
        raise ValueError("no exact-main push or weekly scheduled Docker qualification run is available")
    run_id = run["id"]
    attempt = run["run_attempt"]
    artifacts = list_items(
        f"{base}/actions/runs/{run_id}/artifacts?per_page=100",
        token, "artifacts", api_url,
    )
    artifact_name = f"operatoros-docker-candidate-{source_sha}-{run_id}-{attempt}"
    matches = [artifact for artifact in artifacts if artifact.get("name") == artifact_name]
    if len(matches) != 1:
        raise ValueError("exact-main CI run does not contain one exact candidate artifact")
    artifact = matches[0]
    if (
        artifact.get("expired") is not False
        or not isinstance(artifact.get("id"), int)
        or isinstance(artifact.get("id"), bool)
    ):
        raise ValueError("exact-main Docker candidate artifact is expired or lacks an identity")
    size = artifact.get("size_in_bytes")
    if not isinstance(size, int) or isinstance(size, bool) or size < 1:
        raise ValueError("exact-main Docker candidate artifact is empty")
    run_identity = artifact.get("workflow_run")
    if isinstance(run_identity, dict) and (
        run_identity.get("id") != run_id
        or run_identity.get("head_sha") != source_sha
        or run_identity.get("head_branch") != "main"
    ):
        raise ValueError("Docker candidate artifact metadata does not match its workflow run")
    return {
        "repository": repository,
        "source_sha": source_sha,
        "event": run["event"],
        "run_id": run_id,
        "run_attempt": attempt,
        "run_number": run["run_number"],
        "artifact_id": artifact["id"],
        "artifact_name": artifact_name,
        "artifact_size_in_bytes": size,
        "created_at": artifact.get("created_at"),
        "deployed_artifact_digest": "UNKNOWN",
    }


def verify_download(selection_path: Path, artifact_dir: Path, source_sha: str, tree_sha: str, repository: str) -> dict[str, Any]:
    selection = json.loads(selection_path.read_text(encoding="utf-8"))
    run_id = selection.get("run_id") if isinstance(selection, dict) else None
    attempt = selection.get("run_attempt") if isinstance(selection, dict) else None
    artifact_id = selection.get("artifact_id") if isinstance(selection, dict) else None
    if (
        not isinstance(selection, dict)
        or selection.get("source_sha") != source_sha
        or selection.get("repository") != repository
        or selection.get("event") not in QUALIFIED_EVENTS
        or not isinstance(run_id, int)
        or isinstance(run_id, bool)
        or run_id < 1
        or not isinstance(attempt, int)
        or isinstance(attempt, bool)
        or attempt < 1
        or not isinstance(artifact_id, int)
        or isinstance(artifact_id, bool)
        or artifact_id < 1
        or selection.get("artifact_name") != f"operatoros-docker-candidate-{source_sha}-{run_id}-{attempt}"
        or not SHA.fullmatch(source_sha)
        or not SHA.fullmatch(tree_sha)
    ):
        raise ValueError("scheduled scan selection does not match the current checkout")
    if artifact_dir.is_symlink() or not artifact_dir.is_dir():
        raise ValueError("downloaded Docker candidate artifact directory is missing or unsafe")
    # The source workflow uploads multiple files from one candidate directory.
    # actions/upload-artifact strips their least common ancestor, so download-artifact
    # places those files directly in artifact_dir.
    candidate_root = artifact_dir
    context_path = candidate_root / "qualification-context.json"
    if context_path.is_symlink() or not context_path.is_file():
        raise ValueError("downloaded Docker candidate qualification context is missing or unsafe")
    context = json.loads(context_path.read_text(encoding="utf-8"))
    candidate = context.get("candidate") if isinstance(context, dict) else None
    if (
        not isinstance(candidate, dict)
        or context.get("schema_version") != 1
        or context.get("mode") != "observation"
        or context.get("required_status_check") is not False
        or context.get("artifact_purpose") != "qualification_only_not_a_production_release"
        or context.get("event_name") != selection["event"]
        or context.get("repository") != repository
        or context.get("run_id") != run_id
        or context.get("run_attempt") != attempt
        or candidate.get("kind") != "protected_main_commit"
        or candidate.get("sha") != source_sha
        or candidate.get("tree_sha") != tree_sha
        or candidate.get("ref") != "refs/heads/main"
    ):
        raise ValueError("downloaded Docker candidate context is stale or belongs to a different run")
    archive = candidate_root / "operatoros-docker-candidate.tar"
    files, manifest, archive_sha = release.verify_archive(
        archive, source_sha, require_fresh_database=False
    )
    if manifest.get("source_commit") != source_sha or "docker-images.tar" not in files:
        raise ValueError("downloaded Docker candidate archive does not match the current source")
    return {
        "source_sha": source_sha,
        "tree_sha": tree_sha,
        "run_id": run_id,
        "run_attempt": attempt,
        "artifact_id": artifact_id,
        "artifact_name": selection["artifact_name"],
        "archive_sha256": archive_sha,
        "api_config_digest": manifest["api_image"]["config_digest"],
        "caddy_config_digest": manifest["caddy_image"]["config_digest"],
    }


def command_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    select = commands.add_parser("select")
    select.add_argument("--repository", required=True)
    select.add_argument("--source-sha", required=True)
    select.add_argument("--output", type=Path, required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("--selection", type=Path, required=True)
    verify.add_argument("--artifact-dir", type=Path, required=True)
    verify.add_argument("--source-sha", required=True)
    verify.add_argument("--tree-sha", required=True)
    verify.add_argument("--repository", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "select":
            result = select_candidate(
                args.repository, args.source_sha,
                os.environ.get("GITHUB_TOKEN", ""),
                os.environ.get("GITHUB_API_URL", "https://api.github.com"),
            )
            args.output.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
            output = os.environ.get("GITHUB_OUTPUT")
            if output:
                with open(output, "a", encoding="utf-8") as stream:
                    stream.write(f"run_id={result['run_id']}\n")
                    stream.write(f"run_attempt={result['run_attempt']}\n")
                    stream.write(f"artifact_id={result['artifact_id']}\n")
                    stream.write(f"artifact_name={result['artifact_name']}\n")
        else:
            result = verify_download(
                args.selection, args.artifact_dir, args.source_sha, args.tree_sha, args.repository
            )
        print(json.dumps({"status": "PASS", **result}, sort_keys=True))
        return 0
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print(json.dumps({"status": "FAIL", "reason": str(error)[:300]}))
        return 1


if __name__ == "__main__":
    raise SystemExit(command_main())
