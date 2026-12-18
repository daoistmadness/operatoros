#!/usr/bin/env python3
"""Evaluate observation-mode merge qualification evidence for one exact candidate."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import Request, urlopen


CODEQL_APP_ID = 57789
CODEQL_CHECK_NAME = "CodeQL"
GITHUB_ACTIONS_APP_ID = 15368
CODEQL_ANALYSIS_JOB_NAMES = (
    "Analyze (actions)",
    "Analyze (javascript-typescript)",
    "Analyze (python)",
)
CODEQL_ANALYSIS_EVIDENCE_TYPE = "github_managed_codeql_analysis_jobs"
CODEQL_TIMEOUT_SECONDS = 300
CODEQL_POLL_SECONDS = 15
SHA_PATTERN = re.compile(r"^[0-9a-f]{40}$")
DIGEST_PATTERN = re.compile(r"^[0-9a-f]{64}$")

WORKFLOW_CHECKS = {
    "preflight": "preflight",
    "frontend": "frontend",
    "api": "api",
    "Select E2E scope": "changes",
    "E2E full regression": "e2e-full",
    "E2E regression result": "result",
    "Docker Compose release candidate qualification": "docker-candidate-qualification",
    "Isolated Docker candidate consumer": "docker-candidate-consumer",
}

DOCUMENTATION_PATHS = {
    "AGENTS.md",
    "CHANGELOG.md",
    "COMMANDS.md",
    "CONTRIBUTING.md",
    "README.md",
    ".github/CI.md",
}


def is_sha(value: Any) -> bool:
    return isinstance(value, str) and SHA_PATTERN.fullmatch(value) is not None


def documentation_only(paths: list[str]) -> bool:
    if not paths:
        return False
    try:
        for path in paths:
            path.encode("utf-8", errors="strict")
    except UnicodeEncodeError:
        return False
    return all(
        path in DOCUMENTATION_PATHS
        or (path.startswith("docs/") and path.endswith(".md"))
        for path in paths
    )


def path_digest(paths: list[str]) -> str:
    canonical = json.dumps(sorted(paths), ensure_ascii=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()


def make_non_runtime_evidence(
    *,
    base_sha: str,
    candidate_sha: str,
    tree_sha: str,
    paths: list[str],
    utf8_markdown: bool = True,
) -> dict[str, Any] | None:
    normalized = sorted(set(paths))
    if (
        not is_sha(base_sha)
        or not is_sha(candidate_sha)
        or not is_sha(tree_sha)
        or not utf8_markdown
        or not documentation_only(normalized)
    ):
        return None
    return {
        "policy": "gold-standard-docs-only-v1",
        "base_sha": base_sha,
        "candidate_sha": candidate_sha,
        "tree_sha": tree_sha,
        "changed_paths": normalized,
        "changed_paths_sha256": path_digest(normalized),
        "utf8_markdown": True,
        "reason": "all changed paths are allowlisted Markdown documentation",
    }


def valid_non_runtime_evidence(
    evidence: Any, *, base_sha: str, candidate_sha: str, tree_sha: str
) -> bool:
    if not isinstance(evidence, dict):
        return False
    paths = evidence.get("changed_paths")
    if not isinstance(paths, list) or not all(isinstance(path, str) for path in paths):
        return False
    return (
        evidence.get("policy") == "gold-standard-docs-only-v1"
        and evidence.get("base_sha") == base_sha
        and evidence.get("candidate_sha") == candidate_sha
        and evidence.get("tree_sha") == tree_sha
        and evidence.get("changed_paths_sha256") == path_digest(paths)
        and evidence.get("utf8_markdown") is True
        and evidence.get("reason") == "all changed paths are allowlisted Markdown documentation"
        and documentation_only(paths)
    )


def valid_docker_artifact_identity(
    artifact: Any, *, candidate: dict[str, Any], candidate_sha: str, tree_sha: str
) -> bool:
    if not isinstance(artifact, dict):
        return False
    digest = artifact.get("archive_sha256")
    return (
        is_sha(candidate_sha)
        and is_sha(tree_sha)
        and isinstance(digest, str)
        and DIGEST_PATTERN.fullmatch(digest) is not None
        and artifact.get("source_sha") == candidate_sha
        and artifact.get("tree_sha") == tree_sha
        and artifact.get("run_id") == str(candidate.get("run_id") or "")
        and artifact.get("run_attempt") == str(candidate.get("run_attempt") or "")
        and artifact.get("consumer_source_sha") == candidate_sha
        and artifact.get("consumer_tree_sha") == tree_sha
        and artifact.get("consumer_archive_sha256") == digest
    )


def valid_protected_main_codeql_evidence(codeql: Any, source_sha: str) -> bool:
    if not isinstance(codeql, dict):
        return False
    jobs = codeql.get("analysis_jobs")
    if (
        codeql.get("name") != CODEQL_CHECK_NAME
        or codeql.get("evidence_type") != CODEQL_ANALYSIS_EVIDENCE_TYPE
        or codeql.get("app_id") != GITHUB_ACTIONS_APP_ID
        or codeql.get("head_sha") != source_sha
        or codeql.get("state") != "completed"
        or codeql.get("conclusion") != "success"
        or not isinstance(codeql.get("check_suite_id"), (str, int))
        or not isinstance(jobs, list)
        or len(jobs) != len(CODEQL_ANALYSIS_JOB_NAMES)
    ):
        return False

    jobs_by_name: dict[str, dict[str, Any]] = {}
    for job in jobs:
        if (
            not isinstance(job, dict)
            or not isinstance(job.get("name"), str)
            or job.get("name") in jobs_by_name
        ):
            return False
        jobs_by_name[job.get("name")] = job
    if set(jobs_by_name) != set(CODEQL_ANALYSIS_JOB_NAMES):
        return False

    suite_ids: set[str] = set()
    for name in CODEQL_ANALYSIS_JOB_NAMES:
        job = jobs_by_name[name]
        suite_id = job.get("check_suite_id")
        run_id = job.get("check_run_id")
        url = job.get("url")
        if (
            job.get("app_id") != GITHUB_ACTIONS_APP_ID
            or job.get("head_sha") != source_sha
            or job.get("state") != "completed"
            or job.get("conclusion") != "success"
            or not isinstance(suite_id, (str, int))
            or not str(suite_id)
            or not isinstance(run_id, int)
            or run_id < 1
            or not isinstance(url, str)
            or not url.startswith("https://github.com/daoistmadness/operatoros/actions/runs/")
        ):
            return False
        suite_ids.add(str(suite_id))
    return len(suite_ids) == 1 and str(codeql.get("check_suite_id")) in suite_ids


def evaluate(evidence: dict[str, Any]) -> dict[str, Any]:
    """Return a fail-closed decision from normalized, revision-bound check evidence."""
    candidate = evidence.get("candidate")
    checks = evidence.get("checks")
    failures: list[dict[str, str]] = []
    if not isinstance(candidate, dict):
        candidate = {}
        failures.append({"check": "candidate", "reason": "candidate identity is missing"})
    if not isinstance(checks, dict):
        checks = {}
        failures.append({"check": "checks", "reason": "check evidence is missing"})

    event_name = candidate.get("event")
    candidate_sha = candidate.get("revision")
    source_sha = candidate.get("source_revision")
    tree_sha = candidate.get("tree_sha")
    base_sha = candidate.get("base_revision")
    if event_name not in {"pull_request", "merge_group", "push"}:
        failures.append({"check": "candidate", "reason": "unsupported or missing event"})
    if not is_sha(candidate_sha) or not is_sha(tree_sha) or not is_sha(source_sha):
        failures.append({"check": "candidate", "reason": "candidate or source identity is invalid"})
    if not is_sha(base_sha):
        failures.append({"check": "candidate", "reason": "base revision is missing or invalid"})
    if event_name == "push" and source_sha != candidate_sha:
        failures.append({"check": "candidate", "reason": "protected-main source revision does not match the pushed commit"})
    if event_name in {"pull_request", "merge_group"}:
        if candidate.get("current_base_revision") != base_sha:
            failures.append({"check": "candidate", "reason": "candidate was qualified against a stale or unverifiable base revision"})

    non_runtime_evidence = evidence.get("non_runtime_evidence")
    explicit_non_runtime = valid_non_runtime_evidence(
        non_runtime_evidence,
        base_sha=base_sha or "",
        candidate_sha=candidate_sha or "",
        tree_sha=tree_sha or "",
    )

    for check_name in WORKFLOW_CHECKS:
        check = checks.get(check_name)
        if not isinstance(check, dict):
            failures.append({"check": check_name, "reason": "required check evidence is missing"})
            continue
        if check.get("revision") != candidate_sha:
            failures.append({"check": check_name, "reason": "check belongs to a different candidate revision"})
            continue
        state = check.get("state")
        if state == "success":
            continue
        if (
            state == "not_applicable"
            and check_name in {
                "Docker Compose release candidate qualification",
                "Isolated Docker candidate consumer",
            }
            and explicit_non_runtime
            and valid_non_runtime_evidence(
                check.get("evidence"),
                base_sha=base_sha or "",
                candidate_sha=candidate_sha or "",
                tree_sha=tree_sha or "",
            )
        ):
            continue
        failures.append(
            {"check": check_name, "reason": f"required check state is {state or 'missing'}"}
        )

    codeql = checks.get(CODEQL_CHECK_NAME)
    if not isinstance(codeql, dict):
        failures.append({"check": CODEQL_CHECK_NAME, "reason": "required check evidence is missing"})
    elif (
        event_name == "push"
        and codeql.get("evidence_type") == CODEQL_ANALYSIS_EVIDENCE_TYPE
    ):
        if not valid_protected_main_codeql_evidence(codeql, source_sha or ""):
            failures.append(
                {
                    "check": CODEQL_CHECK_NAME,
                    "reason": "protected-main CodeQL analysis jobs are missing, stale, incomplete, or unsuccessful",
                }
            )
    else:
        if codeql.get("app_id") != CODEQL_APP_ID or codeql.get("name") != CODEQL_CHECK_NAME:
            failures.append({"check": CODEQL_CHECK_NAME, "reason": "check source is not the configured GitHub Code Scanning app"})
        elif codeql.get("head_sha") != source_sha:
            failures.append({"check": CODEQL_CHECK_NAME, "reason": "check belongs to a different source revision"})
        elif codeql.get("state") == "completed" and codeql.get("conclusion") == "success":
            pass
        elif (
            codeql.get("state") == "not_applicable"
            and explicit_non_runtime
            and valid_non_runtime_evidence(
                codeql.get("evidence"),
                base_sha=base_sha or "",
                candidate_sha=candidate_sha or "",
                tree_sha=tree_sha or "",
            )
        ):
            pass
        else:
            state = codeql.get("state")
            conclusion = codeql.get("conclusion")
            failures.append(
                {
                    "check": CODEQL_CHECK_NAME,
                    "reason": f"required check state is {state or 'missing'} ({conclusion or 'no conclusion'})",
                }
            )

    docker_artifact = evidence.get("docker_artifact_identity")
    docker_qualification = checks.get("Docker Compose release candidate qualification")
    docker_consumer = checks.get("Isolated Docker candidate consumer")
    if (
        isinstance(docker_qualification, dict)
        and docker_qualification.get("state") == "success"
        and isinstance(docker_consumer, dict)
        and docker_consumer.get("state") == "success"
        and not valid_docker_artifact_identity(
            docker_artifact,
            candidate=candidate,
            candidate_sha=candidate_sha or "",
            tree_sha=tree_sha or "",
        )
    ):
        failures.append(
            {
                "check": "Docker artifact identity",
                "reason": "qualification and consumer archive identities are missing or do not match the exact candidate",
            }
        )

    return {
        "decision": "ELIGIBLE_OBSERVED" if not failures else "BLOCKED_OBSERVED",
        "mode": "observation",
        "candidate": candidate,
        "checks": checks,
        "docker_artifact_identity": docker_artifact,
        "non_runtime_evidence": non_runtime_evidence,
        "failures": failures,
    }


def event_identity(event_path: Path, candidate_sha: str, tree_sha: str) -> dict[str, Any]:
    event = json.loads(event_path.read_text(encoding="utf-8"))
    if not isinstance(event, dict):
        raise ValueError("GitHub event payload must be an object")
    event_name = os.environ.get("GITHUB_EVENT_NAME", "")
    base_ref: str | None = None
    if event_name == "pull_request":
        pull_request = event.get("pull_request", {})
        if not isinstance(pull_request, dict):
            raise ValueError("pull-request event payload is malformed")
        source_sha = pull_request.get("head", {}).get("sha")
        base_sha = pull_request.get("base", {}).get("sha")
        base_ref = pull_request.get("base", {}).get("ref")
    elif event_name == "merge_group":
        group = event.get("merge_group", {})
        if not isinstance(group, dict):
            raise ValueError("merge-group event payload is malformed")
        source_sha = group.get("head_sha")
        base_sha = group.get("base_sha")
        base_ref = group.get("base_ref")
        if source_sha != candidate_sha:
            raise ValueError("merge-group head does not match the checked candidate")
    elif event_name == "push":
        source_sha = candidate_sha
        base_sha = event.get("before")
        if event.get("ref") != "refs/heads/main":
            raise ValueError("protected-main qualification received a non-main push")
    else:
        raise ValueError(f"unsupported event for aggregate qualification: {event_name or 'missing'}")

    if isinstance(base_ref, str) and base_ref.startswith("refs/heads/"):
        base_ref = base_ref.removeprefix("refs/heads/")
    if isinstance(base_sha, str) and base_sha and set(base_sha) == {"0"}:
        base_sha = None
    return {
        "event": event_name,
        "revision": candidate_sha,
        "source_revision": source_sha,
        "base_revision": base_sha,
        "base_ref": base_ref,
        "tree_sha": tree_sha,
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
    }


def candidate_tree(candidate_sha: str) -> str:
    result = subprocess.run(
        ["git", "rev-parse", f"{candidate_sha}^{{tree}}"],
        check=True,
        capture_output=True,
        text=True,
    )
    tree_sha = result.stdout.strip()
    if not is_sha(tree_sha):
        raise ValueError("candidate tree identity is invalid")
    return tree_sha


def changed_paths(base_sha: str, candidate_sha: str) -> list[str]:
    result = subprocess.run(
        ["git", "diff", "--name-only", "--no-renames", "-z", base_sha, candidate_sha],
        check=True,
        capture_output=True,
    )
    return sorted({path.decode("utf-8", errors="surrogateescape") for path in result.stdout.split(b"\0") if path})


def markdown_content_is_text(base_sha: str, candidate_sha: str, paths: list[str]) -> bool:
    for path in paths:
        found = False
        for revision in (base_sha, candidate_sha):
            tree = subprocess.run(
                ["git", "ls-tree", "-z", revision, "--", path],
                check=True,
                capture_output=True,
            ).stdout
            if not tree:
                continue
            entry = tree.split(b"\0", 1)[0]
            metadata, _, _ = entry.partition(b"\t")
            metadata_parts = metadata.split()
            if (
                len(metadata_parts) != 3
                or metadata_parts[0] != b"100644"
                or metadata_parts[1] != b"blob"
            ):
                return False
            content = subprocess.run(
                ["git", "cat-file", "blob", f"{revision}:{path}"],
                check=True,
                capture_output=True,
            ).stdout
            if b"\0" in content:
                return False
            try:
                content.decode("utf-8", errors="strict")
            except UnicodeDecodeError:
                return False
            found = True
        if not found:
            return False
    return bool(paths)


def repository_api_path(api_url: str, repository: str) -> str:
    parsed = urlparse(api_url)
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("GitHub API URL must use HTTPS")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("GitHub repository identity is invalid")
    return f"{api_url.rstrip('/')}/repos/{repository}"


def github_check_runs(
    api_url: str,
    repository: str,
    revision: str,
    token: str,
    *,
    app_id: int = CODEQL_APP_ID,
    check_name: str | None = CODEQL_CHECK_NAME,
) -> list[dict[str, Any]]:
    if not is_sha(revision):
        raise ValueError("CodeQL source revision is invalid")
    repository_path = repository_api_path(api_url, repository)
    query_values = {"app_id": app_id, "filter": "all", "per_page": 100}
    if check_name is not None:
        query_values["check_name"] = check_name
    query = urlencode(query_values)
    url = f"{repository_path}/commits/{revision}/check-runs?{query}"
    expected_path = urlparse(url).path
    expected_origin = (urlparse(api_url).scheme, urlparse(api_url).netloc)
    collected: list[dict[str, Any]] = []
    expected_count: int | None = None
    observed_count = 0
    for _ in range(10):
        request = Request(
            url,
            headers={
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {token}",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        )
        with urlopen(request, timeout=20) as response:
            payload = json.load(response)
            link_header = response.headers.get("Link", "")
        runs = payload.get("check_runs")
        if not isinstance(runs, list):
            raise ValueError("GitHub Checks API response is missing check runs")
        total_count = payload.get("total_count")
        if not isinstance(total_count, int):
            raise ValueError("GitHub Checks API response is missing its result count")
        expected_count = total_count
        observed_count += len(runs)
        collected.extend(
            run
            for run in runs
            if isinstance(run, dict)
            and (check_name is None or run.get("name") == check_name)
            and isinstance(run.get("app"), dict)
            and run["app"].get("id") == app_id
        )
        next_page = re.search(r'<([^>]+)>;\s*rel="next"', link_header)
        if next_page is None:
            break
        next_url = next_page.group(1)
        next_parts = urlparse(next_url)
        if (next_parts.scheme, next_parts.netloc) != expected_origin or next_parts.path != expected_path:
            raise ValueError("GitHub Checks API pagination changed origin or endpoint")
        url = next_url
    else:
        raise ValueError("GitHub Checks API pagination exceeded its bounded page limit")
    if expected_count is not None and expected_count > observed_count:
        raise ValueError("GitHub Checks API returned an incomplete check result list")
    return collected


def protected_main_codeql_evidence(
    *, api_url: str, repository: str, source_sha: str, token: str
) -> dict[str, Any]:
    runs = github_check_runs(
        api_url,
        repository,
        source_sha,
        token,
        app_id=GITHUB_ACTIONS_APP_ID,
        check_name=None,
    )
    analysis_runs = [
        run
        for run in runs
        if isinstance(run.get("name"), str) and run["name"].startswith("Analyze (")
    ]
    unexpected_names = sorted(
        {run["name"] for run in analysis_runs} - set(CODEQL_ANALYSIS_JOB_NAMES)
    )
    if unexpected_names:
        return {
            "name": CODEQL_CHECK_NAME,
            "evidence_type": CODEQL_ANALYSIS_EVIDENCE_TYPE,
            "app_id": GITHUB_ACTIONS_APP_ID,
            "head_sha": source_sha,
            "state": "unexpected",
            "unexpected_jobs": unexpected_names,
        }

    selected_runs = {
        name: newest_check([run for run in analysis_runs if run.get("name") == name])
        for name in CODEQL_ANALYSIS_JOB_NAMES
    }
    missing_names = [name for name, run in selected_runs.items() if run is None]
    if missing_names:
        return {
            "name": CODEQL_CHECK_NAME,
            "evidence_type": CODEQL_ANALYSIS_EVIDENCE_TYPE,
            "app_id": GITHUB_ACTIONS_APP_ID,
            "head_sha": source_sha,
            "state": "missing",
            "missing_jobs": missing_names,
        }

    runs = [selected_runs[name] for name in CODEQL_ANALYSIS_JOB_NAMES]
    suite_ids = [
        run.get("check_suite", {}).get("id")
        if isinstance(run, dict) and isinstance(run.get("check_suite"), dict)
        else None
        for run in runs
    ]
    if any(not isinstance(suite_id, int) for suite_id in suite_ids) or len(set(suite_ids)) != 1:
        return {
            "name": CODEQL_CHECK_NAME,
            "evidence_type": CODEQL_ANALYSIS_EVIDENCE_TYPE,
            "app_id": GITHUB_ACTIONS_APP_ID,
            "head_sha": source_sha,
            "state": "mismatched",
            "reason": "CodeQL analysis jobs do not belong to one check suite",
        }

    jobs = [
        {
            "name": run.get("name"),
            "app_id": run.get("app", {}).get("id") if isinstance(run.get("app"), dict) else None,
            "head_sha": run.get("head_sha"),
            "check_suite_id": run.get("check_suite", {}).get("id") if isinstance(run.get("check_suite"), dict) else None,
            "state": run.get("status"),
            "conclusion": run.get("conclusion"),
            "check_run_id": run.get("id"),
            "url": run.get("html_url"),
        }
        for run in runs
    ]
    if any(run.get("head_sha") != source_sha for run in runs):
        state, conclusion = "stale", None
    elif any(run.get("status") != "completed" for run in runs):
        state, conclusion = "in_progress", None
    else:
        conclusions = {run.get("conclusion") for run in runs}
        conclusion = "success" if conclusions == {"success"} else next(iter(conclusions), None)
        state = "completed"

    return {
        "name": CODEQL_CHECK_NAME,
        "evidence_type": CODEQL_ANALYSIS_EVIDENCE_TYPE,
        "app_id": GITHUB_ACTIONS_APP_ID,
        "head_sha": source_sha,
        "check_suite_id": suite_ids[0],
        "state": state,
        "conclusion": conclusion,
        "analysis_jobs": jobs,
    }


def current_base_revision(api_url: str, repository: str, base_ref: str, token: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._/-]+", base_ref) or ".." in base_ref:
        raise ValueError("base branch identity is invalid")
    subprocess.run(["git", "check-ref-format", "--branch", base_ref], check=True, capture_output=True)
    repository_path = repository_api_path(api_url, repository)
    encoded_ref = quote(f"heads/{base_ref}", safe="")
    url = f"{repository_path}/git/ref/{encoded_ref}"
    request = Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urlopen(request, timeout=20) as response:
        payload = json.load(response)
    revision = payload.get("object", {}).get("sha")
    if not is_sha(revision):
        raise ValueError("GitHub branch response is missing its commit SHA")
    return revision


def newest_check(runs: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not runs:
        return None
    return max(
        runs,
        key=lambda run: (
            str(run.get("started_at") or run.get("created_at") or ""),
            int(run.get("id") or 0),
        ),
    )


def wait_for_codeql(
    *,
    api_url: str,
    repository: str,
    source_sha: str,
    token: str,
    event_name: str,
    timeout_seconds: int = CODEQL_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout_seconds
    main_evidence: dict[str, Any] | None = None
    while True:
        try:
            run = newest_check(github_check_runs(api_url, repository, source_sha, token))
            if run is None and event_name == "push":
                main_evidence = protected_main_codeql_evidence(
                    api_url=api_url,
                    repository=repository,
                    source_sha=source_sha,
                    token=token,
                )
                if main_evidence.get("state") in {"completed", "stale", "mismatched", "unexpected"}:
                    return main_evidence
        except (HTTPError, URLError, TimeoutError, ValueError) as error:
            if isinstance(error, HTTPError):
                reason = f"GitHub Checks API returned HTTP {error.code}"
            elif isinstance(error, URLError):
                reason = "GitHub Checks API could not be reached"
            elif isinstance(error, TimeoutError):
                reason = "GitHub Checks API request timed out"
            else:
                reason = str(error)
            return {
                "name": CODEQL_CHECK_NAME,
                "evidence_type": CODEQL_ANALYSIS_EVIDENCE_TYPE if event_name == "push" else None,
                "app_id": GITHUB_ACTIONS_APP_ID if event_name == "push" else CODEQL_APP_ID,
                "head_sha": source_sha,
                "state": "api_error",
                "reason": reason,
            }
        if run is not None:
            state = run.get("status")
            conclusion = run.get("conclusion")
            if run.get("head_sha") != source_sha:
                return {
                    "name": CODEQL_CHECK_NAME,
                    "app_id": CODEQL_APP_ID,
                    "head_sha": run.get("head_sha"),
                    "state": "stale",
                    "check_run_id": run.get("id"),
                    "url": run.get("html_url"),
                }
            if state == "completed":
                if conclusion == "success":
                    return {
                        "name": CODEQL_CHECK_NAME,
                        "app_id": CODEQL_APP_ID,
                        "head_sha": source_sha,
                        "state": "completed",
                        "conclusion": conclusion,
                        "check_run_id": run.get("id"),
                        "url": run.get("html_url"),
                    }
                if conclusion in {"neutral", "skipped"}:
                    return {
                        "name": CODEQL_CHECK_NAME,
                        "app_id": CODEQL_APP_ID,
                        "head_sha": source_sha,
                        "state": conclusion,
                        "conclusion": conclusion,
                        "check_run_id": run.get("id"),
                        "url": run.get("html_url"),
                    }
                return {
                    "name": CODEQL_CHECK_NAME,
                    "app_id": CODEQL_APP_ID,
                    "head_sha": source_sha,
                    "state": "completed",
                    "conclusion": conclusion,
                    "check_run_id": run.get("id"),
                    "url": run.get("html_url"),
                }
            if state not in {"queued", "in_progress"}:
                return {
                    "name": CODEQL_CHECK_NAME,
                    "app_id": CODEQL_APP_ID,
                    "head_sha": source_sha,
                    "state": state or "unknown",
                    "check_run_id": run.get("id"),
                    "url": run.get("html_url"),
                }
        if time.monotonic() >= deadline:
            if run is None and event_name == "push" and main_evidence is not None:
                if main_evidence.get("state") == "in_progress":
                    return {**main_evidence, "state": "pending_timeout"}
                return main_evidence
            return {
                "name": CODEQL_CHECK_NAME,
                "app_id": CODEQL_APP_ID,
                "head_sha": source_sha,
                "state": "missing" if run is None else "pending_timeout",
                "check_run_id": None if run is None else run.get("id"),
                "url": None if run is None else run.get("html_url"),
            }
        time.sleep(CODEQL_POLL_SECONDS)


def write_report(report: dict[str, Any], path: Path, summary_path: Path | None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    if summary_path is None:
        return
    checks = report.get("checks", {})
    lines = [
        "## Gold Standard observation result",
        "",
        f"- Decision: `{report.get('decision')}`",
        f"- Event: `{report.get('candidate', {}).get('event')}`",
        f"- Candidate commit: `{report.get('candidate', {}).get('revision')}`",
        f"- Candidate tree: `{report.get('candidate', {}).get('tree_sha')}`",
        f"- Source commit: `{report.get('candidate', {}).get('source_revision')}`",
        f"- Workflow run: `{report.get('candidate', {}).get('run_id')}` attempt `{report.get('candidate', {}).get('run_attempt')}`",
        "",
        "| Check | State | Revision | Evidence |",
        "|---|---|---|---|",
    ]
    for name, check in checks.items():
        if not isinstance(check, dict):
            continue
        state = check.get("state", "missing")
        revision = check.get("revision", check.get("head_sha", "missing"))
        link = check.get("url")
        evidence = f"[run]({link})" if isinstance(link, str) and link.startswith("https://github.com/") else "none"
        lines.append(f"| {name} | {state} | `{revision}` | {evidence} |")
    docker_artifact = report.get("docker_artifact_identity")
    if isinstance(docker_artifact, dict):
        lines.extend(
            [
                "",
                "- Docker artifact source: `" + str(docker_artifact.get("source_sha")) + "`",
                "- Docker artifact tree: `" + str(docker_artifact.get("tree_sha")) + "`",
                "- Docker archive SHA-256: `" + str(docker_artifact.get("archive_sha256")) + "`",
                "- Consumer archive SHA-256: `" + str(docker_artifact.get("consumer_archive_sha256")) + "`",
            ]
        )
    if report.get("failures"):
        lines.extend(["", "### Blocking observations", ""])
        lines.extend(f"- `{item['check']}`: {item['reason']}" for item in report["failures"])
    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write("\n".join(lines) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--event", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--summary", type=Path)
    parser.add_argument("--codeql-timeout-seconds", type=int, default=CODEQL_TIMEOUT_SECONDS)
    args = parser.parse_args()

    try:
        candidate_sha = os.environ.get("GITHUB_SHA", "")
        if not is_sha(candidate_sha):
            raise ValueError("GITHUB_SHA is missing or invalid")
        tree_sha = candidate_tree(candidate_sha)
        candidate = event_identity(args.event, candidate_sha, tree_sha)
        paths: list[str] = []
        path_error = None
        if is_sha(candidate.get("base_revision")):
            try:
                paths = changed_paths(candidate["base_revision"], candidate_sha)
            except subprocess.CalledProcessError:
                path_error = "base-to-candidate diff could not be verified"
        non_runtime = make_non_runtime_evidence(
            base_sha=candidate.get("base_revision") or "",
            candidate_sha=candidate_sha,
            tree_sha=tree_sha,
            paths=paths,
            utf8_markdown=(
                is_sha(candidate.get("base_revision"))
                and documentation_only(paths)
                and markdown_content_is_text(candidate["base_revision"], candidate_sha, paths)
                if paths and is_sha(candidate.get("base_revision"))
                else False
            ),
        )
        needs = json.loads(os.environ.get("GOLD_STANDARD_NEEDS", "{}"))
        checks: dict[str, dict[str, Any]] = {}
        for check_name, job_id in WORKFLOW_CHECKS.items():
            job = needs.get(job_id)
            state = job.get("result") if isinstance(job, dict) else None
            check: dict[str, Any] = {"state": state, "revision": candidate_sha}
            if (
                state == "skipped"
                and check_name in {
                    "Docker Compose release candidate qualification",
                    "Isolated Docker candidate consumer",
                }
                and non_runtime is not None
            ):
                check = {"state": "not_applicable", "revision": candidate_sha, "evidence": non_runtime}
            checks[check_name] = check

        qualification_job = needs.get("docker-candidate-qualification")
        consumer_job = needs.get("docker-candidate-consumer")
        qualification_outputs = qualification_job.get("outputs", {}) if isinstance(qualification_job, dict) else {}
        consumer_outputs = consumer_job.get("outputs", {}) if isinstance(consumer_job, dict) else {}
        if not isinstance(qualification_outputs, dict):
            qualification_outputs = {}
        if not isinstance(consumer_outputs, dict):
            consumer_outputs = {}
        docker_artifact_identity = {
            "source_sha": qualification_outputs.get("source_sha"),
            "tree_sha": qualification_outputs.get("tree_sha"),
            "run_id": qualification_outputs.get("run_id"),
            "run_attempt": qualification_outputs.get("run_attempt"),
            "archive_sha256": qualification_outputs.get("archive_sha256"),
            "consumer_source_sha": consumer_outputs.get("source_sha"),
            "consumer_tree_sha": consumer_outputs.get("tree_sha"),
            "consumer_archive_sha256": consumer_outputs.get("archive_sha256"),
        }

        token = os.environ.get("GITHUB_TOKEN", "")
        source_sha = candidate.get("source_revision")
        if not is_sha(source_sha):
            codeql = {
                "name": CODEQL_CHECK_NAME,
                "app_id": CODEQL_APP_ID,
                "head_sha": source_sha,
                "state": "missing",
                "reason": "event source revision is missing or invalid",
            }
        elif not token:
            codeql = {
                "name": CODEQL_CHECK_NAME,
                "app_id": CODEQL_APP_ID,
                "head_sha": source_sha,
                "state": "api_error",
                "reason": "GitHub Actions token is unavailable",
            }
        else:
            codeql = wait_for_codeql(
                api_url=os.environ.get("GITHUB_API_URL", ""),
                repository=os.environ.get("GITHUB_REPOSITORY", ""),
                source_sha=source_sha,
                token=token,
                event_name=candidate.get("event") or "",
                timeout_seconds=max(1, args.codeql_timeout_seconds),
            )
        if candidate.get("event") in {"pull_request", "merge_group"} and token:
            try:
                candidate["current_base_revision"] = current_base_revision(
                    os.environ.get("GITHUB_API_URL", ""),
                    os.environ.get("GITHUB_REPOSITORY", ""),
                    candidate.get("base_ref") or "",
                    token,
                )
            except (HTTPError, URLError, TimeoutError, ValueError) as error:
                if isinstance(error, HTTPError):
                    reason = f"GitHub base-ref API returned HTTP {error.code}"
                elif isinstance(error, URLError):
                    reason = "GitHub base-ref API could not be reached"
                elif isinstance(error, TimeoutError):
                    reason = "GitHub base-ref API request timed out"
                else:
                    reason = str(error)
                candidate["current_base_revision_error"] = reason
        if codeql.get("state") in {"missing", "neutral", "skipped"} and non_runtime is not None:
            codeql = {**codeql, "state": "not_applicable", "evidence": non_runtime}
        checks[CODEQL_CHECK_NAME] = codeql

        report = evaluate(
            {
                "candidate": candidate,
                "checks": checks,
                "docker_artifact_identity": docker_artifact_identity,
                "non_runtime_evidence": non_runtime,
                "path_error": path_error,
            }
        )
        if path_error:
            report["failures"].append({"check": "applicability", "reason": path_error})
            report["decision"] = "BLOCKED_OBSERVED"
        write_report(report, args.output, args.summary)
        print(json.dumps({"decision": report["decision"], "report": str(args.output)}, sort_keys=True))
        return 0 if report["decision"] == "ELIGIBLE_OBSERVED" else 1
    except (
        OSError,
        ValueError,
        TypeError,
        AttributeError,
        json.JSONDecodeError,
        subprocess.CalledProcessError,
    ) as error:
        report = {
            "decision": "BLOCKED_OBSERVED",
            "mode": "observation",
            "candidate": {"event": os.environ.get("GITHUB_EVENT_NAME"), "revision": os.environ.get("GITHUB_SHA")},
            "checks": {},
            "docker_artifact_identity": None,
            "failures": [{"check": "evidence", "reason": str(error)}],
        }
        write_report(report, args.output, args.summary)
        print(json.dumps({"decision": report["decision"], "reason": str(error)}, sort_keys=True), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
