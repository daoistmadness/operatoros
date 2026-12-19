#!/usr/bin/env python3
"""Capture and verify the exact GitHub revision used for Docker qualification."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Any


SHA = re.compile(r"^[0-9a-f]{40}$")
REPOSITORY = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
ZERO_SHA = "0" * 40


def require_sha(value: Any, field: str) -> str:
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise ValueError(f"{field} must be a full 40-character Git SHA")
    return value


def require_text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value:
        raise ValueError(f"{field} is required")
    return value


def github_identity(
    *,
    event_name: str,
    event: dict[str, Any],
    github_sha: str,
    github_ref: str,
    repository: str,
    run_id: str,
    run_attempt: str,
    checked_out_sha: str,
    checked_out_tree_sha: str,
) -> dict[str, Any]:
    candidate_sha = require_sha(github_sha, "GITHUB_SHA")
    checkout_sha = require_sha(checked_out_sha, "checked-out commit")
    tree_sha = require_sha(checked_out_tree_sha, "checked-out tree")
    if checkout_sha != candidate_sha:
        raise ValueError("checked-out commit does not match GITHUB_SHA")
    if not REPOSITORY.fullmatch(repository):
        raise ValueError("GITHUB_REPOSITORY must have owner/name form")
    if not run_id.isdigit() or int(run_id) < 1:
        raise ValueError("GITHUB_RUN_ID must be a positive integer")
    if not run_attempt.isdigit() or int(run_attempt) < 1:
        raise ValueError("GITHUB_RUN_ATTEMPT must be a positive integer")
    require_text(github_ref, "GITHUB_REF")

    event_identity: dict[str, Any]
    if event_name == "pull_request":
        pull_request = event.get("pull_request")
        if not isinstance(pull_request, dict):
            raise ValueError("pull_request event is missing pull_request metadata")
        number = pull_request.get("number", event.get("number"))
        if not isinstance(number, int) or number < 1:
            raise ValueError("pull_request event is missing a valid PR number")
        head = pull_request.get("head")
        base = pull_request.get("base")
        if not isinstance(head, dict) or not isinstance(base, dict):
            raise ValueError("pull_request event is missing head or base metadata")
        event_identity = {
            "kind": "github_pull_request_integration_candidate",
            "pull_request_number": number,
            "pull_request_head_sha": require_sha(head.get("sha"), "pull_request.head.sha"),
            "pull_request_base_sha": require_sha(base.get("sha"), "pull_request.base.sha"),
        }
    elif event_name == "merge_group":
        merge_group = event.get("merge_group")
        if not isinstance(merge_group, dict):
            raise ValueError("merge_group event is missing merge_group metadata")
        group_head = require_sha(merge_group.get("head_sha"), "merge_group.head_sha")
        group_base = require_sha(merge_group.get("base_sha"), "merge_group.base_sha")
        if group_head != candidate_sha:
            raise ValueError("merge-group head does not match GITHUB_SHA")
        event_identity = {
            "kind": "github_merge_group_candidate",
            "merge_group_head_sha": group_head,
            "merge_group_base_sha": group_base,
        }
    elif event_name == "push":
        if github_ref != "refs/heads/main":
            raise ValueError("automatic push qualification is limited to protected main")
        push = event.get("push") if isinstance(event.get("push"), dict) else event
        after = require_sha(push.get("after"), "push.after")
        before = require_sha(push.get("before"), "push.before")
        if after != candidate_sha:
            raise ValueError("protected-main push.after does not match GITHUB_SHA")
        if before == ZERO_SHA:
            raise ValueError("protected-main push must have a nonzero before revision")
        event_identity = {
            "kind": "protected_main_commit",
            "push_before_sha": before,
            "push_after_sha": after,
        }
    elif event_name == "schedule":
        if github_ref != "refs/heads/main":
            raise ValueError("scheduled Docker qualification is limited to protected main")
        event_identity = {"kind": "protected_main_commit"}
    elif event_name in {"workflow_dispatch", "workflow_call"}:
        event_identity = {
            "kind": "explicit_workflow_revision",
            "workflow_ref": github_ref,
        }
    else:
        raise ValueError(f"unsupported Docker qualification event: {event_name}")

    return {
        "schema_version": 1,
        "mode": "observation",
        "required_status_check": False,
        "artifact_purpose": "qualification_only_not_a_production_release",
        "event_name": event_name,
        "repository": repository,
        "run_id": int(run_id),
        "run_attempt": int(run_attempt),
        "candidate": {
            **event_identity,
            "sha": candidate_sha,
            "tree_sha": tree_sha,
            "ref": github_ref,
        },
    }


def current_context(event_path: Path) -> dict[str, Any]:
    try:
        event = json.loads(event_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError("GitHub event payload could not be read") from error
    if not isinstance(event, dict):
        raise ValueError("GitHub event payload must be a JSON object")

    checked_out_sha = subprocess.run(
        ["git", "rev-parse", "--verify", "HEAD"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    checked_out_tree_sha = subprocess.run(
        ["git", "rev-parse", "--verify", "HEAD^{tree}"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    return github_identity(
        event_name=os.environ.get("GITHUB_EVENT_NAME", ""),
        event=event,
        github_sha=os.environ.get("GITHUB_SHA", ""),
        github_ref=os.environ.get("GITHUB_REF", ""),
        repository=os.environ.get("GITHUB_REPOSITORY", ""),
        run_id=os.environ.get("GITHUB_RUN_ID", ""),
        run_attempt=os.environ.get("GITHUB_RUN_ATTEMPT", ""),
        checked_out_sha=checked_out_sha,
        checked_out_tree_sha=checked_out_tree_sha,
    )


def load_context(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError("qualification context could not be read") from error
    if not isinstance(value, dict):
        raise ValueError("qualification context must be a JSON object")
    return value


def verify_context(expected: dict[str, Any], actual: dict[str, Any]) -> None:
    if expected != actual:
        raise ValueError("Docker qualification context does not match the tested revision and run")


def write_context(path: Path, context: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(context, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    path.chmod(0o600)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    capture = commands.add_parser("capture", help="capture the checked-out workflow revision")
    capture.add_argument("--event", type=Path, required=True)
    capture.add_argument("--output", type=Path, required=True)
    verify = commands.add_parser("verify", help="verify the current checkout against captured identity")
    verify.add_argument("context", type=Path)
    verify.add_argument("--event", type=Path, required=True)
    compare = commands.add_parser("compare", help="compare an artifact identity with the consumer checkout")
    compare.add_argument("artifact_context", type=Path)
    compare.add_argument("current_context", type=Path)
    args = parser.parse_args()

    try:
        if args.command == "capture":
            context = current_context(args.event)
            write_context(args.output, context)
        elif args.command == "verify":
            verify_context(load_context(args.context), current_context(args.event))
        else:
            verify_context(load_context(args.artifact_context), load_context(args.current_context))
    except (OSError, subprocess.CalledProcessError, ValueError) as error:
        print(f"Docker candidate identity verification failed: {error}", file=sys.stderr)
        return 1

    context = load_context(args.output) if args.command == "capture" else load_context(
        args.current_context if args.command == "compare" else args.context
    )
    candidate = context["candidate"]
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as summary:
            summary.write("## Docker candidate identity (observation mode)\n\n")
            summary.write(f"- Event: `{context['event_name']}`; identity type: `{candidate['kind']}`\n")
            summary.write(f"- Candidate commit: `{candidate['sha']}`; tree: `{candidate['tree_sha']}`\n")
            summary.write(f"- Run: `{context['run_id']}` attempt `{context['run_attempt']}`\n")
            summary.write("- Required status check: `false`; artifact purpose: qualification only.\n\n")
    print(f"Docker candidate identity verified: {candidate['sha']} ({candidate['tree_sha']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
