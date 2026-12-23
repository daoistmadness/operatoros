#!/usr/bin/env python3
"""Build, attest, and rehearse a registry-independent Docker candidate on CI."""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PROXY_IP = "172.30.240.2"
API_PROXY_IP = "172.30.240.3"
CLOUDFLARED_PROXY_IP = "172.30.241.2"
API_TUNNEL_IP = "172.30.241.3"
TUNNEL_FIXTURE_COMMAND = (
    "console.log('synthetic tunnel profile ready'); setInterval(() => {}, 1_000)"
)
# Docker Hub's official multi-architecture manifest for Caddy 2.11.9.
CADDY_SOURCE_IMAGE = (
    "docker.io/library/caddy:2.11.9-alpine"
    "@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0"
)
COMMIT = re.compile(r"[0-9a-f]{40}")
IMAGE_REF = re.compile(r"[a-zA-Z0-9._/:@-]+")
BUILD_FAILURE_LOG_BYTES = 16 * 1024
BUILD_FAILURE_LOG_LINES = 40
BUILD_FAILURE_LINE_CHARS = 500
BUILD_SECRET_PATTERNS = (
    re.compile(r"(?i)(\bAuthorization\s*[:=]\s*)[^\r\n]+"),
    re.compile(r"(?i)(\b[\w.-]*(?:token|password|passwd|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+"),
    re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9._~+/-]+=*"),
    re.compile(r"(?i)\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]+|AKIA[0-9A-Z]{16})\b"),
    re.compile(r"(?i)(https?://)[^/\s@]+@"),
    re.compile(r"(?i)([?&](?:token|access_token|key|password|signature|sig)=)[^&\s]+"),
)


class QualificationFailure(RuntimeError):
    def __init__(self, code: str, *, details: dict[str, Any] | None = None):
        super().__init__(code)
        self.code = code
        self.details = details


def classify_rollback_rejection(output: str) -> str:
    message = output.casefold()
    if not message.strip():
        return "rollback_rejection_no_output"

    categories = (
        ("production storage preflight rejected", "storage_root_validation_failed"),
        (
            "could not render the previous release compose configuration",
            "previous_compose_render_failed",
        ),
        (
            "previous release runtime identity is outside the approved rollback contract",
            "previous_identity_outside_contract",
        ),
        (
            "previous release identity, mounts, or storage access preflight failed",
            "previous_identity_mounts_storage_preflight_failed",
        ),
        (
            "previous release has no verified application image reference",
            "previous_api_image_reference_missing",
        ),
        (
            "previous release has no verified caddy image reference",
            "previous_caddy_image_reference_missing",
        ),
        (
            "newer than previous release expected schema",
            "database_newer_than_previous_schema",
        ),
        (
            "cannot determine expected database schema version for previous release",
            "previous_schema_undeterminable",
        ),
        (
            "previous application database validation rejected the schema or fingerprint",
            "previous_database_validation_rejected",
        ),
        (
            "concurrent deployment or rollback in progress",
            "deployment_lock_held",
        ),
        ("maintenance lock is active at", "maintenance_lock_present"),
        ("existing maintenance lock found at", "maintenance_lock_present"),
    )
    for marker, category in categories:
        if marker in message:
            return category
    return "unclassified_rollback_rejection"


def rollback_rehearsal_mode(candidate_schema: str, previous_schema: str) -> str:
    return "compatible_previous_release" if candidate_schema == previous_schema else "incompatible_previous_release"


def run(args: list[str], *, cwd: Path = ROOT, timeout: int = 120) -> str:
    completed = subprocess.run(
        args,
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
        timeout=timeout,
    )
    if completed.returncode != 0:
        message = f"{completed.stdout}\n{completed.stderr}".casefold()
        if (
            "port is already allocated" in message
            or "address already in use" in message
            or "failed to bind" in message
        ):
            code = "port_conflict"
        elif "unhealthy" in message:
            code = "container_unhealthy"
        elif "permission denied" in message or "operation not permitted" in message:
            code = "permission_denied"
        elif (
            "no such object" in message
            or "no such container" in message
            or "no such file or directory" in message
        ):
            code = "resource_not_found"
        elif "invalid mount config" in message or "mount denied" in message:
            code = "mount_configuration_failed"
        elif "synthetic_current_schema_mismatch" in message:
            code = "synthetic_current_schema_mismatch"
        elif "synthetic_s60_fingerprint_mismatch" in message:
            code = "synthetic_s60_fingerprint_mismatch"
        elif "synthetic_data_root_missing" in message:
            code = "synthetic_data_root_missing"
        elif "unable to open database file" in message:
            code = "synthetic_database_open_failed"
        elif "attempt to write a readonly database" in message or "attempt to write a read-only database" in message:
            code = "synthetic_database_read_only"
        elif "no such table:" in message:
            code = "synthetic_database_schema_mismatch"
        elif "schema_version_expectation_mismatch" in message:
            code = "synthetic_schema_expectation_mismatch"
        elif "cannot find module" in message or "could not resolve" in message:
            if "manifest.ts" in message:
                code = "synthetic_manifest_module_resolution_failed"
            elif "@operatoros/db" in message:
                code = "synthetic_db_package_module_resolution_failed"
            else:
                code = "synthetic_module_resolution_failed"
        elif "syntaxerror" in message or "unexpected token" in message:
            code = "synthetic_preparation_script_invalid"
        else:
            code = "command_failed"
        raise QualificationFailure(code)
    return completed.stdout.strip()


def interrupt_process_group_after_marker(
    args: list[str],
    *,
    env: dict[str, str],
    marker: Path,
    marker_timeout: int = 30,
) -> tuple[subprocess.CompletedProcess[str], bool]:
    if marker.exists() or marker.is_symlink():
        raise QualificationFailure("canonical_rollback_interruption_marker_preexisting")

    process = subprocess.Popen(
        args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
        start_new_session=True,
    )
    deadline = time.monotonic() + marker_timeout
    while not marker.is_file() or marker.is_symlink():
        if process.poll() is not None:
            stdout, stderr = process.communicate()
            return subprocess.CompletedProcess(args, process.returncode, stdout, stderr), False
        if time.monotonic() >= deadline:
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                process.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.communicate()
            raise QualificationFailure("canonical_rollback_interruption_marker_timeout")
        time.sleep(0.05)

    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        stdout, stderr = process.communicate(timeout=30)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.communicate()
        raise QualificationFailure("canonical_rollback_interruption_group_did_not_exit") from None
    return subprocess.CompletedProcess(args, process.returncode, stdout, stderr), True


def run_logged(args: list[str], log_path: Path, *, cwd: Path, timeout: int = 1800) -> None:
    with log_path.open("wb") as log:
        completed = subprocess.run(
            args,
            cwd=cwd,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=False,
            timeout=timeout,
        )
    if completed.returncode != 0:
        details = build_failure_log_tail(log_path)
        if details:
            sys.stderr.write("Docker build failed; bounded, redacted output follows:\n")
            sys.stderr.write(details + "\n")
        raise QualificationFailure("build_failed")


def build_failure_log_tail(log_path: Path) -> str:
    try:
        with log_path.open("rb") as log:
            log.seek(0, os.SEEK_END)
            size = log.tell()
            log.seek(max(0, size - BUILD_FAILURE_LOG_BYTES))
            raw = log.read(BUILD_FAILURE_LOG_BYTES).decode("utf-8", errors="replace")
    except OSError:
        return ""

    lines = raw.splitlines()[-BUILD_FAILURE_LOG_LINES:]
    safe_lines: list[str] = []
    for line in lines:
        line = line[:BUILD_FAILURE_LINE_CHARS]
        for pattern in BUILD_SECRET_PATTERNS:
            if pattern.groups:
                line = pattern.sub(r"\1[REDACTED]", line)
            else:
                line = pattern.sub("[REDACTED]", line)
        safe_lines.append(line)
    return "\n".join(safe_lines).strip()


def caddy_build_command(image: str, source: str) -> list[str]:
    return [
        "docker",
        "build",
        "--pull",
        "--platform=linux/amd64",
        "--build-arg",
        f"CADDY_SOURCE_IMAGE={CADDY_SOURCE_IMAGE}",
        "--build-arg",
        f"VCS_REF={source}",
        "--file",
        "deploy/docker/Containerfile.caddy",
        "--tag",
        image,
        ".",
    ]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def root_sha256_file(path: Path) -> str:
    completed = subprocess.run(
        ["sudo", "-n", "sha256sum", "--", str(path)],
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    if completed.returncode != 0:
        raise QualificationFailure("synthetic_database_hash_failed")
    digest = completed.stdout.split(maxsplit=1)[0]
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise QualificationFailure("synthetic_database_hash_invalid")
    return digest


def validate_rollback_image_database(
    image: str,
    api_env: Path,
    data_dir: Path,
    expected_schema: str,
) -> dict[str, str]:
    docker_args = [
        "docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges", "--user", "1000:1000", "--env-file", str(api_env),
        "-e", "OPERATOROS_DATA_DIR=/var/lib/operatoros/data",
        "-v", f"{data_dir}:/var/lib/operatoros/data:ro",
        "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m",
        "--entrypoint", "bun", image,
    ]
    schema = run([
        *docker_args,
        "packages/db/src/schema-version-cli.ts", "--format", "current",
    ])
    database_validation = subprocess.run(
        [
            *docker_args,
            "packages/db/src/db-cli.ts", "validate", "--data-dir", "/var/lib/operatoros/data",
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    output = f"{database_validation.stdout}\n{database_validation.stderr}"
    if schema == expected_schema:
        if database_validation.returncode != 0 or "VALID " + expected_schema not in output:
            raise QualificationFailure("compatible_rollback_image_validation_failed")
        disposition = "COMPATIBLE"
    else:
        if database_validation.returncode == 0 or "DATABASE_MIGRATION_REQUIRED" not in output:
            raise QualificationFailure("incompatible_rollback_image_not_rejected")
        disposition = "REJECTED_INCOMPATIBLE"
    return {"schema": schema, "disposition": disposition}


def write_release_fixture(
    release_dir: Path,
    *,
    source: str,
    api_image: str,
    caddy_image: str,
    schema: str,
    compose_source: Path,
) -> None:
    if (
        not COMMIT.fullmatch(source)
        or not IMAGE_REF.fullmatch(api_image)
        or not IMAGE_REF.fullmatch(caddy_image)
        or not schema
        or release_dir.exists()
        or release_dir.is_symlink()
    ):
        raise QualificationFailure("rollback_release_fixture_invalid")
    compose_dir = release_dir / "deploy/docker"
    compose_dir.mkdir(mode=0o700, parents=True)
    for name in ("docker-compose.yml", "Caddyfile", "api.env.example"):
        source_file = compose_source / name
        if not source_file.is_file() or source_file.is_symlink():
            raise QualificationFailure("rollback_release_compose_source_invalid")
        shutil.copy2(source_file, compose_dir / name)
    write_private_file(
        release_dir / "manifest.json",
        json.dumps(
            {
                "source_commit": source,
                "database_schema_version": schema,
                "api_image": {"reference": api_image},
                "caddy_image": {"reference": caddy_image},
            },
            indent=2,
            sort_keys=True,
        )
        + "\n",
    )
    write_private_file(release_dir / ".schema_version", schema + "\n")


def load_release_test_helpers() -> Any:
    path = ROOT / "scripts/docker-candidate-release.py"
    spec = importlib.util.spec_from_file_location("docker_candidate_release_qualification", path)
    if spec is None or spec.loader is None:
        raise QualificationFailure("release_test_helpers_unavailable")
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception:
        raise QualificationFailure("release_test_helpers_unavailable") from None
    return module


def qualify_canonical_rollback(
    *,
    private_root: Path,
    data_dir: Path,
    deploy_dir: Path,
    api_env: Path,
    source: str,
    rollback_source: str,
    expected_schema: str,
    rollback_schema: str,
    api_image: str,
    rollback_image: str,
    caddy_image: str,
    candidate_context: Path,
    rollback_context: Path,
    runtime_state: dict[str, Any],
) -> dict[str, Any]:
    runtime_state["substage"] = "preflight"
    project = "operatoros"
    containers = ("operatoros-api", "operatoros-caddy")
    if not project_resources(project, containers):
        raise QualificationFailure("canonical_rollback_project_already_exists")
    runtime_state.update(
        {
            "owned": True,
            "compose_env": str(private_root / "canonical-rollback-compose.env"),
            "compose_file": str(deploy_dir / "releases" / source / "deploy/docker/docker-compose.yml"),
        }
    )

    releases_dir = deploy_dir / "releases"
    runtime_state["substage"] = "release_fixture_creation"
    releases_dir.mkdir(mode=0o700)
    candidate_release = releases_dir / source
    rollback_release = releases_dir / rollback_source
    candidate_compose_source = candidate_context / "deploy/docker"
    rollback_compose_source = rollback_context / "deploy/docker"
    write_release_fixture(
        candidate_release,
        source=source,
        api_image=api_image,
        caddy_image=caddy_image,
        schema=expected_schema,
        compose_source=candidate_compose_source,
    )
    write_release_fixture(
        rollback_release,
        source=rollback_source,
        api_image=rollback_image,
        caddy_image=caddy_image,
        schema=rollback_schema,
        compose_source=rollback_compose_source,
    )
    run(["chown", "-R", "1000:1000", "--", str(releases_dir)])
    current_link = deploy_dir / "current"
    if current_link.exists() or current_link.is_symlink():
        raise QualificationFailure("canonical_rollback_current_pointer_not_empty")
    current_link.symlink_to(candidate_release, target_is_directory=True)
    previous_file = deploy_dir / ".previous_release"
    write_private_file(previous_file, str(rollback_release) + "\n")
    run(["chown", "1000:1000", "--", str(previous_file)])

    api_port = get_free_port()
    http_port = get_free_port()
    while http_port == api_port:
        http_port = get_free_port()
    compose_env = private_root / "canonical-rollback-compose.env"
    write_private_file(
        compose_env,
        compose_environment(
            api_image=api_image,
            caddy_image=caddy_image,
            api_env=api_env,
            data_dir=data_dir,
            deploy_dir=deploy_dir,
            caddyfile=candidate_release / "deploy/docker/Caddyfile",
            api_port=api_port,
            http_port=http_port,
        ),
    )
    current_compose = candidate_release / "deploy/docker/docker-compose.yml"
    compose = [
        "docker",
        "compose",
        "--project-name",
        project,
        "--profile",
        "local",
        "--env-file",
        str(compose_env),
        "--file",
        str(current_compose),
    ]
    runtime_state["substage"] = "candidate_compose_validation"
    run([*compose, "config", "--quiet"], timeout=30)

    runtime_state["substage"] = "candidate_fixture_storage_preparation"
    release_helpers = load_release_test_helpers()
    marker = release_helpers.add_persistence_marker(data_dir, source)
    attachment = release_helpers.add_synthetic_attachment(data_dir, source)
    run(["chown", "-R", "1000:1000", "--", str(data_dir)])
    prepare_synthetic_runtime_acls(data_dir, deploy_dir)
    prepare_synthetic_caddy_storage(deploy_dir)
    validate_synthetic_runtime_storage(data_dir, deploy_dir)

    runtime_state["substage"] = "candidate_startup"
    run([*compose, "up", "--detach"], timeout=180)
    wait_ready(f"http://127.0.0.1:{http_port}/ready")
    verify_routes(http_port)
    runtime_state["substage"] = "candidate_storage_preflight"
    validate_synthetic_runtime_storage(data_dir, deploy_dir)
    candidate_running_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]
    )
    candidate_caddy_running_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]
    )
    runtime_state["substage"] = "candidate_identity_and_data_check"
    if (
        candidate_running_id != image_id(api_image)
        or candidate_caddy_running_id != image_id(caddy_image)
        or not container_is_running("operatoros-api")
        or not container_is_running("operatoros-caddy")
    ):
        raise QualificationFailure("canonical_rollback_candidate_image_mismatch")
    if not release_helpers.has_persistence_marker(data_dir, marker, source, as_root=True):
        raise QualificationFailure("canonical_rollback_persistence_marker_missing_before")
    if not release_helpers.has_synthetic_attachment(data_dir, source, attachment):
        raise QualificationFailure("canonical_rollback_attachment_missing_before")

    runtime_state["substage"] = "incompatible_fixture_creation"
    versions = json.loads(run(["bun", "packages/db/src/schema-version-cli.ts", "--format", "order"]))
    if not isinstance(versions, list) or rollback_schema not in versions:
        raise QualificationFailure("canonical_rollback_schema_order_invalid")
    if expected_schema not in versions:
        raise QualificationFailure("canonical_rollback_schema_order_invalid")
    rollback_schema_index = versions.index(rollback_schema)
    expected_schema_index = versions.index(expected_schema)
    incompatible_previous_release = (
        rollback_rehearsal_mode(expected_schema, rollback_schema) == "incompatible_previous_release"
    )
    if incompatible_previous_release:
        if expected_schema_index <= rollback_schema_index:
            raise QualificationFailure("canonical_rollback_schema_direction_invalid")
        incompatible_schema = rollback_schema
        incompatible_release = rollback_release
    else:
        if rollback_schema_index < 1:
            raise QualificationFailure("canonical_rollback_incompatible_fixture_unavailable")
        incompatible_schema = versions[rollback_schema_index - 1]
        incompatible_release = releases_dir / f"incompatible-{source[:12]}-{incompatible_schema}"
        write_release_fixture(
            incompatible_release,
            source=rollback_source,
            api_image=rollback_image,
            caddy_image=caddy_image,
            schema=incompatible_schema,
            compose_source=rollback_compose_source,
        )
        run(["chown", "-R", "1000:1000", "--", str(incompatible_release)])
    write_private_file(previous_file, str(incompatible_release) + "\n")
    runtime_state["substage"] = "incompatible_schema_verifier"
    schema_check = subprocess.run(
        [
            "python3",
            str(ROOT / "scripts/verify-rollback-schema.py"),
            str(data_dir),
            str(incompatible_release),
            str(deploy_dir),
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    expected_error = (
        "newer than previous release expected schema"
        if expected_schema_index > versions.index(incompatible_schema)
        else "does not match previous release expected schema"
    )
    if schema_check.returncode == 0:
        raise QualificationFailure("canonical_rollback_schema_verifier_accepted_incompatible_schema")
    if expected_error not in schema_check.stderr or "Rollback rejected" not in schema_check.stderr:
        raise QualificationFailure("canonical_rollback_schema_verifier_wrong_rejection")

    rollback_env = dict(os.environ)
    rollback_env.update(
        {
            "OPERATOROS_DEPLOY_DIR": str(deploy_dir),
            "OPERATOROS_DATA_DIR": str(data_dir),
            "OPERATOROS_API_ENV_FILE": str(api_env),
            "OPERATOROS_API_PORT": str(api_port),
            "OPERATOROS_HTTP_PORT": str(http_port),
            "OPERATOROS_ALLOWED_ORIGIN": f"http://127.0.0.1:{http_port}",
            "OPERATOROS_CADDYFILE": str(incompatible_release / "deploy/docker/Caddyfile"),
            "COMPOSE_PROFILES": "local",
        }
    )
    database_hash_before_incompatible_rollback = root_sha256_file(data_dir / "operatoros.sqlite")
    runtime_state["substage"] = "incompatible_schema_rejection"
    incompatible = subprocess.run(
        ["bash", str(ROOT / "scripts/docker-deploy.sh"), "rollback", str(deploy_dir)],
        capture_output=True,
        text=True,
        check=False,
        timeout=180,
        env=rollback_env,
    )
    incompatible_rejection_category = (
        "rollback_not_rejected"
        if incompatible.returncode == 0
        else classify_rollback_rejection(f"{incompatible.stdout}\n{incompatible.stderr}")
    )
    runtime_state["incompatible_rollback_rejection_category"] = incompatible_rejection_category
    if current_link.resolve() != candidate_release.resolve():
        raise QualificationFailure("canonical_rollback_incompatible_schema_mutated_pointer")
    if not release_helpers.has_persistence_marker(data_dir, marker, source, as_root=True):
        raise QualificationFailure("canonical_rollback_incompatible_schema_lost_database_marker")
    if not release_helpers.has_synthetic_attachment(data_dir, source, attachment):
        raise QualificationFailure("canonical_rollback_incompatible_schema_lost_attachment")
    database_unchanged_after_rejection = (
        root_sha256_file(data_dir / "operatoros.sqlite") == database_hash_before_incompatible_rollback
    )
    if not database_unchanged_after_rejection:
        raise QualificationFailure("canonical_rollback_incompatible_schema_mutated_database")
    if incompatible.returncode == 0:
        raise QualificationFailure("canonical_rollback_incompatible_schema_not_rejected")
    if incompatible_rejection_category != "database_newer_than_previous_schema":
        raise QualificationFailure("canonical_rollback_incompatible_schema_wrong_rejection")

    if incompatible_previous_release:
        runtime_state["substage"] = "incompatible_previous_release_state_verification"
        candidate_running = container_is_running("operatoros-api")
        candidate_caddy_running = container_is_running("operatoros-caddy")
        candidate_after_rejection = run(
            ["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]
        )
        candidate_caddy_after_rejection = run(
            ["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]
        )
        wait_ready(f"http://127.0.0.1:{http_port}/ready")
        lock_probe = subprocess.run(
            ["flock", "-n", str(deploy_dir / ".deploy.lock"), "true"],
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
        )
        if (
            not candidate_running
            or not candidate_caddy_running
            or candidate_after_rejection != candidate_running_id
            or candidate_caddy_after_rejection != candidate_caddy_running_id
            or lock_probe.returncode != 0
            or (deploy_dir / ".maintenance_lock").exists()
        ):
            raise QualificationFailure("canonical_rollback_incompatible_rejection_state_invalid")
        database_status = synthetic_database_status(data_dir, expected_schema, as_root=True)
        if not database_status["schema_checksum_valid"]:
            raise QualificationFailure("canonical_rollback_incompatible_rejection_database_integrity_failed")
        runtime_state["substage"] = "complete"
        return {
            "status": "PASS",
            "previous_source_commit": rollback_source,
            "candidate_api_image_id": candidate_running_id,
            "candidate_caddy_image_id": candidate_caddy_running_id,
            "rollback_api_image_id": None,
            "caddy_image_id": candidate_caddy_running_id,
            "incompatible_schema_rejected_before_pointer_change": True,
            "database_unchanged_after_incompatible_rejection": True,
            "candidate_still_running_after_incompatible_rejection": True,
            "deployment_lock_released_after_incompatible_rejection": True,
            "maintenance_lock_absent": True,
            "interruption_recovery": "NOT_APPLICABLE_PREVIOUS_RELEASE_INCOMPATIBLE",
            "database_marker_preserved": True,
            "synthetic_attachment_preserved": True,
            "database_validation": database_status,
            "database_recovery_performed": False,
        }

    write_private_file(previous_file, str(rollback_release) + "\n")
    rollback_env["OPERATOROS_CADDYFILE"] = str(rollback_release / "deploy/docker/Caddyfile")
    runtime_state["substage"] = "interruption_injection"
    interrupt_bin = private_root / "interrupt-bin"
    interrupt_bin.mkdir(mode=0o700)
    interrupt_link = interrupt_bin / "ln"
    interrupt_marker = private_root / "rollback-pointer-updated.marker"
    real_ln = shutil.which("ln")
    if not real_ln:
        raise QualificationFailure("canonical_rollback_interruption_tool_unavailable")
    write_private_file(
        interrupt_link,
        "#!/usr/bin/env bash\n"
        "set -euo pipefail\n"
        f"{Path(real_ln).resolve()} \"$@\"\n"
        "if [[ \"${!#}\" == \"${OPERATOROS_INTERRUPT_CURRENT_LINK:-}\" ]]; then\n"
        "  printf 'pointer-updated\\n' > \"${OPERATOROS_INTERRUPT_MARKER:?}\"\n"
        "  exec sleep 600\n"
        "fi\n",
    )
    interrupt_link.chmod(0o700)
    interrupted_env = dict(rollback_env)
    interrupted_env["PATH"] = str(interrupt_bin) + os.pathsep + os.environ.get("PATH", "")
    interrupted_env["OPERATOROS_INTERRUPT_CURRENT_LINK"] = str(current_link)
    interrupted_env["OPERATOROS_INTERRUPT_MARKER"] = str(interrupt_marker)
    interrupted, marker_observed = interrupt_process_group_after_marker(
        ["bash", str(ROOT / "scripts/docker-deploy.sh"), "rollback", str(deploy_dir)],
        env=interrupted_env,
        marker=interrupt_marker,
    )
    runtime_state["substage"] = "interruption_state_verification"
    pointer_updated = current_link.resolve() == rollback_release.resolve()
    runtime_state["interruption_marker_observed"] = marker_observed
    runtime_state["interruption_pointer_updated"] = pointer_updated
    runtime_state["interruption_process_returncode"] = interrupted.returncode
    runtime_state["interruption_rollback_rejection_category"] = (
        "not_applicable"
        if marker_observed
        else classify_rollback_rejection(f"{interrupted.stdout}\n{interrupted.stderr}")
    )
    if not marker_observed:
        raise QualificationFailure("canonical_rollback_interruption_marker_not_observed")
    if not pointer_updated:
        raise QualificationFailure("canonical_rollback_interruption_pointer_not_updated")
    if interrupted.returncode not in (-signal.SIGTERM, 128 + signal.SIGTERM):
        raise QualificationFailure("canonical_rollback_interruption_signal_not_observed")
    candidate_after_interrupt = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]
    )
    candidate_caddy_after_interrupt = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]
    )
    candidate_still_running = container_is_running("operatoros-api")
    candidate_caddy_still_running = container_is_running("operatoros-caddy")
    lock_probe = subprocess.run(
        ["flock", "-n", str(deploy_dir / ".deploy.lock"), "true"],
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
    )
    if (
        candidate_after_interrupt != candidate_running_id
        or candidate_caddy_after_interrupt != candidate_caddy_running_id
        or not candidate_still_running
        or not candidate_caddy_still_running
        or lock_probe.returncode != 0
        or (deploy_dir / ".maintenance_lock").exists()
    ):
        raise QualificationFailure("canonical_rollback_interruption_state_invalid")
    wait_ready(f"http://127.0.0.1:{http_port}/ready")

    runtime_state["substage"] = "canonical_rollback_recovery"
    started = time.monotonic()
    recovered = subprocess.run(
        ["bash", str(ROOT / "scripts/docker-deploy.sh"), "rollback", str(deploy_dir)],
        capture_output=True,
        text=True,
        check=False,
        timeout=240,
        env=rollback_env,
    )
    rollback_seconds = round(time.monotonic() - started, 2)
    if recovered.returncode != 0 or current_link.resolve() != rollback_release.resolve():
        raise QualificationFailure("canonical_rollback_recovery_failed")
    runtime_state["substage"] = "rolled_back_runtime_and_data_verification"
    rollback_running_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]
    )
    caddy_running_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]
    )
    wait_ready(f"http://127.0.0.1:{http_port}/ready")
    verify_rollback_routes(http_port)
    if (
        rollback_running_id != image_id(rollback_image)
        or caddy_running_id != image_id(caddy_image)
        or not release_helpers.has_persistence_marker(data_dir, marker, source, as_root=True)
        or not release_helpers.has_synthetic_attachment(data_dir, source, attachment)
    ):
        raise QualificationFailure("canonical_rollback_data_or_image_verification_failed")
    final_database = synthetic_database_status(data_dir, expected_schema, as_root=True)
    if not final_database["schema_checksum_valid"]:
        raise QualificationFailure("canonical_rollback_database_integrity_failed")

    runtime_state["substage"] = "repeated_rollback_recovery"
    repeated_started = time.monotonic()
    repeated = subprocess.run(
        ["bash", str(ROOT / "scripts/docker-deploy.sh"), "rollback", str(deploy_dir)],
        capture_output=True,
        text=True,
        check=False,
        timeout=240,
        env=rollback_env,
    )
    repeated_rollback_seconds = round(time.monotonic() - repeated_started, 2)
    runtime_state["substage"] = "repeated_rollback_verification"
    repeated_lock_probe = subprocess.run(
        ["flock", "-n", str(deploy_dir / ".deploy.lock"), "true"],
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
    )
    if (
        repeated.returncode != 0
        or current_link.resolve() != rollback_release.resolve()
        or repeated_lock_probe.returncode != 0
        or (deploy_dir / ".maintenance_lock").exists()
    ):
        raise QualificationFailure("canonical_rollback_repeated_recovery_failed")
    wait_ready(f"http://127.0.0.1:{http_port}/ready")
    verify_rollback_routes(http_port)
    repeated_running_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]
    )
    repeated_caddy_id = run(
        ["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]
    )
    if (
        repeated_running_id != rollback_running_id
        or repeated_caddy_id != caddy_running_id
        or not release_helpers.has_persistence_marker(data_dir, marker, source, as_root=True)
        or not release_helpers.has_synthetic_attachment(data_dir, source, attachment)
    ):
        raise QualificationFailure("canonical_rollback_repeated_data_or_image_verification_failed")
    repeated_database = synthetic_database_status(data_dir, expected_schema, as_root=True)
    if not repeated_database["schema_checksum_valid"]:
        raise QualificationFailure("canonical_rollback_repeated_database_integrity_failed")
    runtime_state["substage"] = "complete"
    return {
        "status": "PASS",
        "previous_source_commit": rollback_source,
        "candidate_api_image_id": candidate_running_id,
        "candidate_caddy_image_id": candidate_caddy_running_id,
        "rollback_api_image_id": rollback_running_id,
        "caddy_image_id": caddy_running_id,
        "incompatible_schema_rejected_before_pointer_change": True,
        "interruption_boundary": "after_previous_release_pointer_update_before_compose_activation",
        "interrupted_command_exit_code": interrupted.returncode,
        "candidate_still_running_after_interruption": (
            candidate_after_interrupt == candidate_running_id
            and candidate_caddy_after_interrupt == candidate_caddy_running_id
            and candidate_still_running
            and candidate_caddy_still_running
        ),
        "deployment_lock_released_after_interruption": True,
        "maintenance_lock_absent": True,
        "recovery_command_exit_code": recovered.returncode,
        "rollback_seconds": rollback_seconds,
        "repeated_rollback_recovery_exit_code": repeated.returncode,
        "repeated_rollback_seconds": repeated_rollback_seconds,
        "repeated_rollback_deployment_lock_released": repeated_lock_probe.returncode == 0,
        "database_marker_preserved": True,
        "synthetic_attachment_preserved": True,
        "database_validation": repeated_database,
        "database_recovery_performed": False,
    }


def ensure_ci_root(output: Path) -> tuple[Path, Path]:
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise QualificationFailure("github_runner_required")
    if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise QualificationFailure("github_hosted_runner_required")
    raw_temp = os.environ.get("RUNNER_TEMP")
    if not raw_temp:
        raise QualificationFailure("runner_temp_missing")
    runner_temp = Path(raw_temp).resolve(strict=True)
    if output.is_symlink():
        raise QualificationFailure("candidate_output_root_invalid")
    output = output.resolve()
    if output.parent != runner_temp or output.exists():
        raise QualificationFailure("candidate_output_root_invalid")
    if runner_temp == ROOT or ROOT in runner_temp.parents or runner_temp in ROOT.parents:
        raise QualificationFailure("runner_temp_overlaps_repository")
    output.mkdir(mode=0o700)
    try:
        private_root = Path(tempfile.mkdtemp(prefix="operatoros-docker-rehearsal-", dir=runner_temp))
    except OSError:
        output.rmdir()
        raise
    if private_root.resolve().parent != runner_temp or private_root.is_symlink():
        raise QualificationFailure("rehearsal_root_invalid")
    return output, private_root


def extract_commit(commit: str, context: Path, work: Path) -> None:
    if not COMMIT.fullmatch(commit):
        raise QualificationFailure("source_commit_invalid")
    context.mkdir(mode=0o700)
    archive = work / f"source-{commit}.tar"
    run(["git", "archive", "--format=tar", "--output", str(archive), commit])
    with tarfile.open(archive, "r:") as source:
        source.extractall(context, filter="data")


def prepare_rollback_containerfile(candidate_context: Path, rollback_context: Path) -> None:
    candidate_containerfile = candidate_context / "deploy/docker/Containerfile.api"
    rollback_containerfile = rollback_context / "deploy/docker/Containerfile.api"
    if (
        candidate_containerfile.is_symlink()
        or not candidate_containerfile.is_file()
        or rollback_containerfile.is_symlink()
        or not rollback_containerfile.is_file()
    ):
        raise QualificationFailure("rollback_containerfile_invalid")

    # Keep the prior application source for schema compatibility checks, but
    # use the selected release's container recipe so expired package pins in
    # historical revisions do not prevent building the rollback fixture.
    rollback_containerfile.write_bytes(candidate_containerfile.read_bytes())


def image_id(image: str) -> str:
    value = run(["docker", "image", "inspect", "--format", "{{.Id}}", image])
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise QualificationFailure("image_identity_invalid")
    return value


def container_is_running(container: str) -> bool:
    state = run(["docker", "inspect", "--format", "{{.State.Status}}", container])
    if state not in {"created", "running", "paused", "restarting", "removing", "exited", "dead"}:
        raise QualificationFailure("container_state_invalid")
    return state == "running"


def image_revision(image: str) -> str:
    return run(
        [
            "docker",
            "image",
            "inspect",
            "--format",
            '{{ index .Config.Labels "org.opencontainers.image.revision" }}',
            image,
        ]
    )


def verify_application_image(image: str) -> None:
    contract = r"""
set -eu
test "$(id -u):$(id -g)" = "1001:1000"
test -f /app/apps/api/src/import/excel-reader.worker.ts
test -f /app/apps/api/src/backup-cli.ts
test -f /app/apps/api/src/cli/admin-recovery.ts
test -f /app/packages/db/src/s57-migration.sql
test -f /app/packages/db/src/s58-migration.sql
test -f /app/packages/sheetjs-fork/xlsx.js
test -f /app/openapi/operatoros.openapi.json
test -f /app/apps/web/build/client/_shell.html
test -f /app/apps/web/build/client/.frontend-assets.json
test "$(stat -c '%a:%u:%g' /app/apps/web/build/client)" = "755:1000:1000"
test "$(stat -c '%a:%u:%g' /app/apps/web/build/client/_shell.html)" = "644:1000:1000"
test "$(stat -c '%a:%u:%g' /app/apps/web/build/client/.frontend-assets.json)" = "644:1000:1000"
forbidden_file=$(find /app -xdev -type f \( -name '*.sqlite' -o -name '*.sqlite3' -o -name '*.sqlite-*' -o -name '*.db' -o -name '*.bak' -o -name '.env' -o -name '.env.*' -o -name 'api.env' -o -name '*.pem' -o -name '*.key' \) -print -quit)
test -z "$forbidden_file"
forbidden_dir=$(find /app -xdev -type d \( -iname backups -o -iname attachments -o -iname uploads \) -print -quit)
test -z "$forbidden_dir"
"""
    run(
        [
            "docker", "run", "--rm", "--network", "none", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--user", "1001:1000", "--entrypoint", "sh", image, "-ec", contract,
        ],
        timeout=60,
    )


def prepare_synthetic_runtime_acls(data_dir: Path, deploy_dir: Path) -> None:
    script = r"""
import os, pathlib, struct, sys

def blob(entries):
    return struct.pack("<I", 2) + b"".join(struct.pack("<HHI", *entry) for entry in entries)

def set_acl(path, entries, default=False):
    os.setxattr(path, "system.posix_acl_default" if default else "system.posix_acl_access", blob(entries), follow_symlinks=False)

api_directory = [(1, 7, 0xffffffff), (2, 7, 1000), (2, 7, 1001), (4, 0, 0xffffffff), (16, 7, 0xffffffff), (32, 0, 0xffffffff)]
api_file = [(1, 6, 0xffffffff), (2, 6, 1000), (2, 6, 1001), (4, 0, 0xffffffff), (16, 6, 0xffffffff), (32, 0, 0xffffffff)]
caddy_directory = [(1, 7, 0xffffffff), (2, 7, 1001), (4, 0, 0xffffffff), (16, 7, 0xffffffff), (32, 0, 0xffffffff)]

data = pathlib.Path(sys.argv[1])
deploy = pathlib.Path(sys.argv[2])
for path in [data, *data.rglob("*")]:
    if path.is_symlink():
        raise SystemExit("synthetic API data contains a symlink")
    if path.is_dir():
        os.chmod(path, 0o2770, follow_symlinks=False)
        set_acl(path, api_directory)
        set_acl(path, api_directory, default=True)
        os.chmod(path, 0o2770, follow_symlinks=False)
    elif path.is_file():
        os.chmod(path, 0o660, follow_symlinks=False)
        set_acl(path, api_file)
        os.chmod(path, 0o660, follow_symlinks=False)
    else:
        raise SystemExit("synthetic API data contains a special file")

for path in (deploy / "caddy-data", deploy / "caddy-config"):
    if path.is_symlink() or not path.is_dir():
        raise SystemExit("synthetic Caddy storage path is invalid")
    os.chmod(path, 0o2770, follow_symlinks=False)
    set_acl(path, caddy_directory)
    os.chmod(path, 0o2770, follow_symlinks=False)
"""
    run(["sudo", "-n", sys.executable, "-c", script, str(data_dir), str(deploy_dir)], timeout=30)


def prepare_synthetic_caddy_storage(deploy_dir: Path) -> None:
    script = r"""
import errno
import os
import pathlib
import stat
import sys

def clear_acl(path):
    for attribute in ("system.posix_acl_access", "system.posix_acl_default"):
        try:
            os.removexattr(path, attribute, follow_symlinks=False)
        except OSError as error:
            if error.errno not in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
                raise

deploy = pathlib.Path(sys.argv[1])
for name in ("caddy-data", "caddy-config"):
    root = deploy / name
    if root.is_symlink() or not root.is_dir():
        raise SystemExit("synthetic Caddy storage path is invalid")
    stack = [root]
    while stack:
        path = stack.pop()
        metadata = path.lstat()
        if stat.S_ISLNK(metadata.st_mode):
            raise SystemExit("synthetic Caddy storage contains a symlink")
        if stat.S_ISDIR(metadata.st_mode):
            os.chown(path, 1001, 1000, follow_symlinks=False)
            clear_acl(path)
            os.chmod(path, 0o700, follow_symlinks=False)
            stack.extend(sorted(path.iterdir()))
        elif stat.S_ISREG(metadata.st_mode):
            os.chown(path, 1001, 1000, follow_symlinks=False)
            clear_acl(path)
            os.chmod(path, 0o600, follow_symlinks=False)
        else:
            raise SystemExit("synthetic Caddy storage contains a special file")
"""
    run(["sudo", "-n", sys.executable, "-c", script, str(deploy_dir)], timeout=30)


def validate_synthetic_runtime_storage(data_dir: Path, deploy_dir: Path) -> None:
    command = (
        'source "$1"; validate_runtime_storage_access "$2" "$3" "1001:1000" "false"'
    )
    # The private CI root belongs to the runner, but the synthetic deploy root
    # is intentionally mode 0700 and owned by UID 1000. Run this read-only
    # metadata check as root so the runner UID cannot block traversal first.
    run(
        [
            "sudo",
            "-n",
            "bash",
            "-c",
            command,
            "bash",
            str(ROOT / "scripts/docker-deploy.sh"),
            str(data_dir),
            str(deploy_dir),
        ],
        timeout=30,
    )


def get_free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def write_private_file(path: Path, content: str) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(content)


def synthetic_api_environment(auth_secret: str, backup_key: str) -> str:
    return (
        f"AUTH_COOKIE_SECRET={auth_secret}\n"
        f"BACKUP_ENCRYPTION_KEY={backup_key}\n"
        "BACKUP_ENCRYPTION_KEY_ID=synthetic-ci\n"
        f"TRUSTED_PROXY_ADDRESSES={PROXY_IP},{CLOUDFLARED_PROXY_IP}\n"
        "ENABLE_DESTRUCTIVE_OPERATIONS=false\n"
    )


def compose_environment(
    *,
    api_image: str,
    caddy_image: str,
    api_env: Path,
    data_dir: Path,
    deploy_dir: Path,
    caddyfile: Path,
    api_port: int,
    http_port: int,
) -> str:
    values = {
        "OPERATOROS_API_IMAGE": api_image,
        "OPERATOROS_CADDY_IMAGE": caddy_image,
        "OPERATOROS_API_ENV_FILE": str(api_env),
        "OPERATOROS_DATA_DIR": str(data_dir),
        "OPERATOROS_DEPLOY_DIR": str(deploy_dir),
        "OPERATOROS_CADDYFILE": str(caddyfile),
        "OPERATOROS_API_PORT": str(api_port),
        "OPERATOROS_HTTP_PORT": str(http_port),
        "OPERATOROS_ALLOWED_ORIGIN": f"http://127.0.0.1:{http_port}",
        "OPERATOROS_CLOUDFLARED_TOKEN_FILE": str(deploy_dir / "cloudflared.token"),
        "OPERATOROS_CADDY_PROXY_IP": PROXY_IP,
        "OPERATOROS_API_PROXY_IP": API_PROXY_IP,
        "OPERATOROS_CLOUDFLARED_PROXY_IP": CLOUDFLARED_PROXY_IP,
        "OPERATOROS_API_TUNNEL_IP": API_TUNNEL_IP,
    }
    if any("\n" in value or "\r" in value for value in values.values()):
        raise QualificationFailure("compose_environment_invalid")
    return "".join(f"{key}={value}\n" for key, value in values.items())


def compose_command(project: str, env_file: Path, override: Path, *args: str) -> list[str]:
    return [
        "docker",
        "compose",
        "--project-name",
        project,
        "--profile",
        "local",
        "--env-file",
        str(env_file),
        "--file",
        str(ROOT / "deploy/docker/docker-compose.yml"),
        "--file",
        str(override),
        *args,
    ]


def compose_down_command(project: str, env_file: Path, override: Path) -> list[str]:
    return compose_command(
        project,
        env_file,
        override,
        "--profile",
        "cloudflare",
        "down",
        "--remove-orphans",
        "--timeout",
        "20",
    )


def startup_log_signals(output: str) -> list[str]:
    signals = {
        "sqlite_open_failed": "unable to open database file",
        "sqlite_busy": "database is locked",
        "sqlite_database_invalid": "sqlite_notadb",
        "sqlite_database_corrupt": "sqlite_corrupt",
        "database_integrity_failed": "database_integrity_failed",
        "database_schema_invalid": "database_schema_invalid",
        "database_migration_required": "database_migration_required",
        "database_checksum_mismatch": "database_checksum_mismatch",
        "legacy_database_requires_manual_migration": "data_dir_legacy_database_requires_manual_migration",
        "multiple_database_layouts": "data_dir_multiple_databases",
        "backup_lock_unavailable": "backup_operation_lock_unavailable",
        "backup_lock_invalid": "backup_operation_lock_invalid",
        "backup_lock_busy": "backup_operation_locked",
        "auth_secret_configuration": "auth_cookie_secret",
        "backup_key_configuration": "backup_encryption_key",
        "filesystem_permission_denied": "permission denied",
        "filesystem_path_missing": "no such file or directory",
        "container_entrypoint_invalid": "exec format error",
        "listener_port_conflict": "address already in use",
    }
    lowered = output.casefold()
    return sorted(signal for signal, needle in signals.items() if needle in lowered)


def container_diagnostics(name: str) -> dict[str, Any]:
    unavailable = {
        "state": "unavailable",
        "exit_code": None,
        "oom_killed": False,
        "restart_count": None,
        "health_status": "unavailable",
        "health_exit_codes": [],
        "startup_signals": [],
    }
    try:
        inspected = subprocess.run(
            ["docker", "container", "inspect", name],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
        if inspected.returncode != 0:
            return unavailable
        value = json.loads(inspected.stdout)
        if not isinstance(value, list) or not value or not isinstance(value[0], dict):
            return unavailable
        container = value[0]
        state = container.get("State")
        if not isinstance(state, dict):
            return unavailable
        status = state.get("Status")
        health = state.get("Health")
        health_logs = health.get("Log", []) if isinstance(health, dict) else []
        if not isinstance(health_logs, list):
            health_logs = []
        recent_health_logs = health_logs[-5:]
        exit_codes = [
            row["ExitCode"]
            for row in recent_health_logs
            if isinstance(row, dict) and isinstance(row.get("ExitCode"), int)
        ]
        health_status = health.get("Status") if isinstance(health, dict) else "none"
        result = {
            "state": status if status in {"created", "running", "paused", "restarting", "removing", "exited", "dead"} else "unknown",
            "exit_code": state.get("ExitCode") if isinstance(state.get("ExitCode"), int) else None,
            "oom_killed": state.get("OOMKilled") is True,
            "restart_count": container.get("RestartCount") if isinstance(container.get("RestartCount"), int) else None,
            "health_status": health_status if health_status in {"none", "starting", "healthy", "unhealthy"} else "unknown",
            "health_exit_codes": exit_codes,
            "startup_signals": [],
        }
        health_output = "\n".join(
            row.get("Output", "")
            for row in recent_health_logs
            if isinstance(row, dict) and isinstance(row.get("Output"), str)
        )
        logs = subprocess.run(
            ["docker", "logs", "--tail", "100", name],
            capture_output=True,
            text=True,
            errors="replace",
            check=False,
            timeout=15,
        )
        log_output = f"{logs.stdout}\n{logs.stderr}" if logs.returncode == 0 else ""
        result["startup_signals"] = startup_log_signals(f"{health_output}\n{log_output}")
        return result
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError, TypeError, UnicodeError):
        return unavailable


def status_code(url: str) -> int:
    try:
        with urlopen(url, timeout=3) as response:
            response.read(1)
            return response.status
    except HTTPError as error:
        return error.code
    except (TimeoutError, URLError, OSError):
        return 0


def response(url: str, accept: str | None = None) -> tuple[int, Any, bytes]:
    request = Request(url, headers={"Accept": accept} if accept is not None else {})
    try:
        with urlopen(request, timeout=5) as result:
            return result.status, result.headers, result.read()
    except HTTPError as error:
        return error.code, error.headers, error.read()
    except (TimeoutError, URLError, OSError):
        return 0, {}, b""


def is_sqlite_ready(url: str) -> bool:
    try:
        with urlopen(url, timeout=3) as response:
            if response.status != 200:
                return False
            value = json.loads(response.read())
            return value.get("ready") is True and value.get("persistence") == "sqlite"
    except (TimeoutError, URLError, OSError, json.JSONDecodeError, AttributeError):
        return False


def wait_ready(url: str, timeout_seconds: int = 120) -> None:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        if is_sqlite_ready(url):
            return
        time.sleep(2)
    raise QualificationFailure("api_readiness_timeout")


def verify_routes(http_port: int) -> None:
    base = f"http://127.0.0.1:{http_port}"
    for path in ("/health", "/ready", "/openapi/json"):
        status, headers, body = response(f"{base}{path}", "application/json")
        if status != 200 or "application/json" not in headers.get("Content-Type", ""):
            raise QualificationFailure("application_json_route_failed")
        if path == "/openapi/json":
            try:
                if not isinstance(json.loads(body), dict):
                    raise ValueError
            except (json.JSONDecodeError, ValueError):
                raise QualificationFailure("openapi_document_invalid") from None

    if status_code(f"{base}/health") != 200 or status_code(f"{base}/ready") != 200:
        raise QualificationFailure("api_health_route_failed")
    for path in ("/", "/students", "/attendance"):
        status, headers, body = response(f"{base}{path}", "text/html")
        if status != 200 or "text/html" not in headers.get("Content-Type", "") or b"<!doctype html" not in body.lower():
            raise QualificationFailure("spa_deep_link_failed")
        vary = headers.get("Vary", "")
        if not any(value.strip().lower() == "accept" for value in vary.split(",")):
            raise QualificationFailure("spa_vary_accept_missing")

    for accept in ("application/json", "*/*"):
        status, headers, body = response(f"{base}/students", accept)
        if not 200 <= status < 500 or "application/json" not in headers.get("Content-Type", ""):
            raise QualificationFailure("accept_json_negotiation_failed")
        if not any(value.strip().lower() == "accept" for value in headers.get("Vary", "").split(",")):
            raise QualificationFailure("negotiated_vary_accept_missing")
        try:
            json.loads(body)
        except json.JSONDecodeError:
            raise QualificationFailure("negotiated_json_body_invalid") from None

    status, _, shell = response(f"{base}/", "text/html")
    asset_match = re.search(rb"(?:src|href)=[\"']([^\"']*/assets/[^\"']+)[\"']", shell)
    if status != 200 or asset_match is None:
        raise QualificationFailure("static_asset_reference_missing")
    asset_path = asset_match.group(1).decode("utf-8")
    asset_status, asset_headers, _ = response(urljoin(base, asset_path))
    cache = asset_headers.get("Cache-Control", "").lower()
    if asset_status != 200 or "immutable" not in cache or "max-age=31536000" not in cache:
        raise QualificationFailure("hashed_asset_cache_policy_failed")

    for path in ("/missing-candidate-asset.js", "/.env", "/.frontend-assets.json", "/__dev/reload"):
        if status_code(f"{base}{path}") != 404:
            raise QualificationFailure("production_private_route_not_404")


def verify_rollback_routes(http_port: int) -> None:
    """Check the prior application image's API while preserving synthetic SQLite state."""
    base = f"http://127.0.0.1:{http_port}"
    for path in ("/health", "/ready", "/openapi/json"):
        status, headers, body = response(f"{base}{path}", "application/json")
        if status != 200 or "application/json" not in headers.get("Content-Type", ""):
            raise QualificationFailure("rollback_application_route_failed")
        try:
            if not isinstance(json.loads(body), dict):
                raise ValueError
        except (json.JSONDecodeError, ValueError):
            raise QualificationFailure("rollback_application_response_invalid") from None


def project_resources(project: str, containers: tuple[str, ...]) -> bool:
    try:
        for command in (
            ["docker", "container", "ls", "--all", "--quiet"],
            ["docker", "network", "ls", "--quiet"],
            ["docker", "volume", "ls", "--quiet"],
        ):
            completed = subprocess.run(
                [*command, "--filter", f"label=com.docker.compose.project={project}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if completed.returncode != 0 or completed.stdout.strip():
                return False
        for name in containers:
            completed = subprocess.run(
                ["docker", "container", "ls", "--all", "--quiet", "--filter", f"name=^/{name}$"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if completed.returncode != 0 or completed.stdout.strip():
                return False
    except (OSError, subprocess.TimeoutExpired):
        return False
    return True


def verify_proxy_networks(caddy_container: str, cloudflared_container: str, api_container: str) -> None:
    def inspect_container(container: str) -> dict[str, Any]:
        inspected = json.loads(run(["docker", "container", "inspect", container]))
        if not isinstance(inspected, list) or not inspected or not isinstance(inspected[0], dict):
            raise QualificationFailure("proxy_container_identity_invalid")
        return inspected[0]

    caddy = inspect_container(caddy_container)
    cloudflared = inspect_container(cloudflared_container)
    api = inspect_container(api_container)
    host_config = cloudflared.get("HostConfig")
    if not isinstance(host_config, dict) or host_config.get("PortBindings"):
        raise QualificationFailure("cloudflared_host_port_exposed")

    caddy_networks = caddy.get("NetworkSettings", {}).get("Networks")
    cloudflared_networks = cloudflared.get("NetworkSettings", {}).get("Networks")
    api_networks = api.get("NetworkSettings", {}).get("Networks")
    if not all(isinstance(networks, dict) for networks in (caddy_networks, cloudflared_networks, api_networks)):
        raise QualificationFailure("proxy_network_configuration_invalid")

    def matching_network(networks: dict[str, Any], suffix: str) -> tuple[str, dict[str, Any]]:
        matches = [(name, value) for name, value in networks.items() if name.endswith(suffix)]
        if len(matches) != 1 or not isinstance(matches[0][1], dict):
            raise QualificationFailure("proxy_network_missing")
        return matches[0]

    caddy_name, caddy_network = matching_network(caddy_networks, "_operatoros-net")
    api_proxy_name, api_proxy_network = matching_network(api_networks, "_operatoros-net")
    origin_name, cloudflared_origin_network = matching_network(
        cloudflared_networks, "_operatoros-tunnel-origin"
    )
    api_origin_name, api_origin_network = matching_network(
        api_networks, "_operatoros-tunnel-origin"
    )
    if caddy_name != api_proxy_name or origin_name != api_origin_name:
        raise QualificationFailure("api_proxy_network_mismatch")
    if caddy_network.get("IPAddress") != PROXY_IP or api_proxy_network.get("IPAddress") != API_PROXY_IP:
        raise QualificationFailure(
            "local_proxy_address_mismatch",
            details={
                "expected": {"caddy": PROXY_IP, "api": API_PROXY_IP},
                "observed": {
                    "caddy": caddy_network.get("IPAddress"),
                    "api": api_proxy_network.get("IPAddress"),
                },
            },
        )
    if (
        cloudflared_origin_network.get("IPAddress") != CLOUDFLARED_PROXY_IP
        or api_origin_network.get("IPAddress") != API_TUNNEL_IP
    ):
        raise QualificationFailure(
            "tunnel_proxy_address_mismatch",
            details={
                "network": origin_name,
                "expected": {"cloudflared": CLOUDFLARED_PROXY_IP, "api": API_TUNNEL_IP},
                "observed": {
                    "cloudflared": cloudflared_origin_network.get("IPAddress"),
                    "api": api_origin_network.get("IPAddress"),
                },
            },
        )

    network = json.loads(run(["docker", "network", "inspect", origin_name]))
    if not isinstance(network, list) or not network or network[0].get("Internal") is not True:
        raise QualificationFailure("cloudflared_origin_network_not_internal")


def assert_image_references_available(images: list[str]) -> None:
    for image in images:
        found = subprocess.run(
            ["docker", "image", "ls", "--quiet", "--no-trunc", "--filter", f"reference={image}"],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        if found.returncode != 0:
            raise QualificationFailure("image_ownership_check_failed")
        if found.stdout.strip():
            raise QualificationFailure("image_reference_already_exists")


def remove_owned_images(images: list[str]) -> bool:
    try:
        for image in images:
            found = subprocess.run(
                ["docker", "image", "ls", "--quiet", "--no-trunc", "--filter", f"reference={image}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if found.returncode != 0:
                return False
            if found.stdout.strip():
                removed = subprocess.run(
                    ["docker", "image", "rm", image],
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=60,
                )
                if removed.returncode != 0:
                    return False
            remaining = subprocess.run(
                ["docker", "image", "ls", "--quiet", "--no-trunc", "--filter", f"reference={image}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if remaining.returncode != 0 or remaining.stdout.strip():
                return False
    except (OSError, subprocess.TimeoutExpired):
        return False
    return True


def record_cleanup_result(report: dict[str, Any], details: dict[str, Any]) -> bool:
    report["cleanup_details"] = details
    required = ["project_resources_absent", "owned_images_absent", "private_root_removed"]
    if "canonical_rollback_project_resources_absent" in details:
        required.append("canonical_rollback_project_resources_absent")
    verified = all(
        details.get(key) is True
        for key in required
    )
    report["cleanup_verified"] = verified
    if not verified:
        report["cleanup_failure_code"] = "cleanup_unverified"
        report.setdefault("failure_code", "cleanup_unverified")
    return verified


def record_qualification_failure(
    report: dict[str, Any],
    stage: str,
    error: Exception,
    runtime_state: dict[str, Any],
) -> None:
    report["failure_stage"] = stage
    report["failure_code"] = error.code if isinstance(error, QualificationFailure) else "qualification_error"
    if stage == "canonical_rollback_runtime_rehearsal":
        exception_type = runtime_state.get("failure_exception_type")
        report["failure_exception_type"] = (
            exception_type if isinstance(exception_type, str) else type(error).__name__
        )
        substage = runtime_state.get("substage")
        if isinstance(substage, str) and re.fullmatch(r"[a-z0-9_]+", substage):
            report["failure_substage"] = substage
        interruption_state = {
            key: runtime_state[key]
            for key in (
                "interruption_marker_observed",
                "interruption_pointer_updated",
                "interruption_process_returncode",
                "interruption_rollback_rejection_category",
                "incompatible_rollback_rejection_category",
            )
            if key in runtime_state
        }
        if interruption_state:
            report["interruption_state"] = interruption_state


def canonical_rollback_worker(payload: str) -> dict[str, Any]:
    runtime_state: dict[str, Any] = {"owned": False}
    try:
        request = json.loads(payload)
        if not isinstance(request, dict):
            raise QualificationFailure("canonical_rollback_worker_input_invalid")
        expected_fields = {
            "runner_temp",
            "private_root",
            "data_dir",
            "deploy_dir",
            "api_env",
            "source",
            "rollback_source",
            "expected_schema",
            "rollback_schema",
            "api_image",
            "rollback_image",
            "caddy_image",
            "candidate_context",
            "rollback_context",
        }
        if set(request) != expected_fields:
            raise QualificationFailure("canonical_rollback_worker_input_invalid")
        runner_temp = Path(request["runner_temp"])
        private_root = Path(request["private_root"])
        if (
            not runner_temp.is_absolute()
            or runner_temp.is_symlink()
            or not private_root.is_absolute()
            or private_root.is_symlink()
        ):
            raise QualificationFailure("canonical_rollback_worker_root_invalid")
        runner_temp = runner_temp.resolve(strict=True)
        private_root = private_root.resolve(strict=True)
        metadata = private_root.stat(follow_symlinks=False)
        if (
            private_root.parent != runner_temp
            or not private_root.name.startswith("operatoros-docker-rehearsal-")
            or stat.S_IMODE(metadata.st_mode) != 0o700
            or metadata.st_uid == 0
            or runner_temp == ROOT
            or ROOT in runner_temp.parents
            or runner_temp in ROOT.parents
        ):
            raise QualificationFailure("canonical_rollback_worker_root_invalid")
        expected_paths = {
            "data_dir": private_root / "data",
            "deploy_dir": private_root / "deploy",
            "api_env": private_root / "api.env",
            "candidate_context": private_root / "build/candidate-source",
            "rollback_context": private_root / "build/rollback-source",
        }
        paths: dict[str, Path] = {"private_root": private_root}
        for field, expected in expected_paths.items():
            path = Path(request[field])
            if not path.is_absolute() or path != expected or path.is_symlink():
                raise QualificationFailure("canonical_rollback_worker_path_invalid")
            resolved = path.resolve(strict=True)
            if resolved != expected or (field == "api_env" and not path.is_file()):
                raise QualificationFailure("canonical_rollback_worker_path_invalid")
            paths[field] = resolved
        result = qualify_canonical_rollback(
            private_root=paths["private_root"],
            data_dir=paths["data_dir"],
            deploy_dir=paths["deploy_dir"],
            api_env=paths["api_env"],
            source=request["source"],
            rollback_source=request["rollback_source"],
            expected_schema=request["expected_schema"],
            rollback_schema=request["rollback_schema"],
            api_image=request["api_image"],
            rollback_image=request["rollback_image"],
            caddy_image=request["caddy_image"],
            candidate_context=paths["candidate_context"],
            rollback_context=paths["rollback_context"],
            runtime_state=runtime_state,
        )
        return {"status": "PASS", "result": result, "runtime_state": runtime_state}
    except Exception as error:
        code = error.code if isinstance(error, QualificationFailure) else "qualification_error"
        if not isinstance(code, str) or not re.fullmatch(r"[a-z0-9_]+", code):
            code = "qualification_error"
        runtime_state["failure_exception_type"] = type(error).__name__
        return {
            "status": "FAIL",
            "failure_code": code,
            "runtime_state": runtime_state,
        }


def qualify_canonical_rollback_as_root(
    *,
    private_root: Path,
    data_dir: Path,
    deploy_dir: Path,
    api_env: Path,
    source: str,
    rollback_source: str,
    expected_schema: str,
    rollback_schema: str,
    api_image: str,
    rollback_image: str,
    caddy_image: str,
    candidate_context: Path,
    rollback_context: Path,
    runtime_state: dict[str, Any],
) -> dict[str, Any]:
    """Run the deployment exercise with elevated access to its synthetic host roots."""
    command = [
        sys.executable,
        str(ROOT / "scripts/docker-candidate-qualification.py"),
        "--canonical-rollback-worker",
        json.dumps(
            {
                "runner_temp": os.environ.get("RUNNER_TEMP", ""),
                "private_root": str(private_root),
                "data_dir": str(data_dir),
                "deploy_dir": str(deploy_dir),
                "api_env": str(api_env),
                "source": source,
                "rollback_source": rollback_source,
                "expected_schema": expected_schema,
                "rollback_schema": rollback_schema,
                "api_image": api_image,
                "rollback_image": rollback_image,
                "caddy_image": caddy_image,
                "candidate_context": str(candidate_context),
                "rollback_context": str(rollback_context),
            },
            separators=(",", ":"),
        ),
    ]
    completed = run_as_ci_root(command, timeout=1500)
    try:
        worker_report = json.loads(completed.stdout)
    except json.JSONDecodeError:
        raise QualificationFailure("canonical_rollback_worker_report_invalid") from None
    if not isinstance(worker_report, dict) or not isinstance(worker_report.get("runtime_state"), dict):
        raise QualificationFailure("canonical_rollback_worker_report_invalid")
    runtime_state.update(worker_report["runtime_state"])
    if completed.returncode != 0 or worker_report.get("status") != "PASS":
        error_type = worker_report.get("runtime_state", {}).get("failure_exception_type")
        if isinstance(error_type, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", error_type):
            runtime_state["failure_exception_type"] = error_type
        code = worker_report.get("failure_code")
        if not isinstance(code, str) or not re.fullmatch(r"[a-z0-9_]+", code):
            code = "canonical_rollback_worker_failed"
        raise QualificationFailure(code)
    result = worker_report.get("result")
    if not isinstance(result, dict):
        raise QualificationFailure("canonical_rollback_worker_report_invalid")
    return result


def run_as_ci_root(command: list[str], *, timeout: int) -> subprocess.CompletedProcess[str]:
    bun = shutil.which("bun")
    docker_config = os.environ.get("DOCKER_CONFIG")
    if not bun or not docker_config:
        raise QualificationFailure("canonical_rollback_worker_runtime_unavailable")
    path = os.pathsep.join(
        [str(Path(bun).parent), "/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"]
    )
    completed = subprocess.run(
        [
            "sudo",
            "-n",
            "--",
            "/usr/bin/env",
            "-i",
            f"PATH={path}",
            "HOME=/root",
            f"DOCKER_CONFIG={docker_config}",
            "DOCKER_CONTEXT=default",
            *command,
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=timeout,
    )
    return completed


def remove_private_root(private_root: Path) -> bool:
    raw_runner_temp = os.environ.get("RUNNER_TEMP")
    if (
        not raw_runner_temp
        or private_root.is_symlink()
        or not private_root.name.startswith("operatoros-docker-rehearsal-")
    ):
        return False
    try:
        runner_temp = Path(raw_runner_temp).resolve(strict=True)
        if private_root.parent.resolve(strict=True) != runner_temp:
            return False
        if not private_root.exists():
            return True
        metadata = private_root.lstat()
        if (
            not stat.S_ISDIR(metadata.st_mode)
            or metadata.st_uid != os.getuid()
            or stat.S_IMODE(metadata.st_mode) not in {0o700, 0o710}
        ):
            return False
        resolved = private_root.resolve(strict=True)
        if resolved.parent != runner_temp or not resolved.is_dir():
            return False
        removed = subprocess.run(
            ["sudo", "rm", "-rf", "--", str(resolved)],
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        return removed.returncode == 0 and not resolved.exists()
    except (OSError, subprocess.TimeoutExpired):
        return False


def make_synthetic_database(data_dir: Path) -> str:
    schema = run(["bun", "packages/db/src/schema-version-cli.ts", "--format", "current"])
    run(
        [
            "bun",
            "packages/db/src/dev-db-cli.ts",
            "ensure",
            "--repo",
            str(ROOT),
            "--data-dir",
            str(data_dir),
            "--expected-schema",
            schema,
        ],
        timeout=120,
    )
    return schema


def synthetic_database_status(
    data_dir: Path,
    expected_schema: str,
    *,
    as_root: bool = False,
    cli_expected_schema: str | None = None,
) -> dict[str, Any]:
    bun = shutil.which("bun")
    if not bun:
        raise QualificationFailure("bun_not_found")
    command = [bun, "packages/db/src/dev-db-cli.ts", "status"]
    if as_root:
        command = ["sudo", "-n", "--", *command]
    raw = run(
        [
            *command,
            "--repo",
            str(ROOT),
            "--data-dir",
            str(data_dir),
            "--expected-schema",
            cli_expected_schema or expected_schema,
        ],
        timeout=30,
    )
    state = json.loads(raw)
    # dev-db-cli status only accepts the candidate's current schema. Historical
    # upgrade fixtures are checked by their head version and forward migration state.
    historical = cli_expected_schema is not None and cli_expected_schema != expected_schema
    if (
        not isinstance(state, dict)
        or state.get("layout") != "CANONICAL"
        or state.get("schema_head") != expected_schema
        or state.get("integrity") != "ok"
        or state.get("quick_check") != "ok"
        or state.get("foreign_key_violations") != 0
        or (
            not historical
            and state.get("schema_checksum_valid") is not True
        )
        or (
            historical
            and (
                state.get("ledger") != "valid"
                or state.get("compatibility") != "NEEDS_FORWARD_MIGRATION"
            )
        )
    ):
        raise QualificationFailure("synthetic_database_invalid")
    return {
        "schema_head": state["schema_head"],
        "integrity": state["integrity"],
        "quick_check": state["quick_check"],
        "foreign_key_violations": state["foreign_key_violations"],
        "schema_checksum_valid": state["schema_checksum_valid"] is True,
        "file_size_bytes": state.get("file_size", 0),
    }


def rollback_source_commit(source: str, source_ref: str) -> str:
    if source_ref == "refs/heads/main":
        return run(["git", "rev-parse", f"{source}^1"])
    main = run(["git", "rev-parse", "origin/main"])
    return run(["git", "merge-base", source, main])


def create_bundle(
    output: Path,
    *,
    source: str,
    rollback_source: str,
    api_image: str,
    api_config_digest: str,
    caddy_image: str,
    caddy_config_digest: str,
    runtime: dict[str, Any],
) -> Path:
    bundle = output / "release"
    deploy = bundle / "deploy/docker"
    deploy.mkdir(parents=True, mode=0o700)
    for name in ("docker-compose.yml", "Caddyfile", "api.env.example"):
        shutil.copy2(ROOT / "deploy/docker" / name, deploy / name)
    (bundle / "compose.env.example").write_text(
        "\n".join(
            (
                f"OPERATOROS_API_IMAGE={api_image}",
                f"OPERATOROS_CADDY_IMAGE={caddy_image}",
                "OPERATOROS_API_ENV_FILE=/replace/with/private/api.env",
                "OPERATOROS_DATA_DIR=/replace/with/private/operatoros-data",
                "OPERATOROS_DEPLOY_DIR=/replace/with/private/deploy",
                "OPERATOROS_CADDYFILE=/replace/with/extracted/deploy/docker/Caddyfile",
                "OPERATOROS_API_PORT=18090",
                "OPERATOROS_HTTP_PORT=18088",
                "OPERATOROS_ALLOWED_ORIGIN=http://127.0.0.1:18088",
                "OPERATOROS_CLOUDFLARED_TOKEN_FILE=/replace/with/private/deploy/cloudflared.token",
                f"OPERATOROS_CADDY_PROXY_IP={PROXY_IP}",
                f"OPERATOROS_API_PROXY_IP={API_PROXY_IP}",
                f"OPERATOROS_CLOUDFLARED_PROXY_IP={CLOUDFLARED_PROXY_IP}",
                f"OPERATOROS_API_TUNNEL_IP={API_TUNNEL_IP}",
                "",
            )
        ),
        encoding="utf-8",
    )
    image_archive = output / "docker-images.tar"
    image_archive.replace(bundle / "docker-images.tar")
    files = []
    for path in sorted(bundle.rglob("*")):
        if path.is_file():
            files.append(
                {
                    "path": path.relative_to(bundle).as_posix(),
                    "size": path.stat().st_size,
                    "sha256": sha256_file(path),
                }
            )
    manifest = {
        "schema_version": 1,
        "source_commit": source,
        "rollback_fixture_commit": rollback_source,
        "api_image": {"reference": api_image, "config_digest": api_config_digest},
        "caddy_image": {
            "reference": caddy_image,
            "source_reference": CADDY_SOURCE_IMAGE,
            "config_digest": caddy_config_digest,
        },
        "runtime": {
            "bun": runtime["bun"],
            "bun_binary_sha256": runtime["bunBinarySha256"],
            "sqlite": runtime["sqlite"],
            "sqlite_source_id": runtime["sqliteSourceId"],
            "fts5": runtime["fts5"],
            "finding_status": runtime["findingStatus"],
        },
        "files": files,
        "api_credentials": "not included; examples only",
    }
    (bundle / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    archive_path = output / "operatoros-docker-candidate.tar"
    with tarfile.open(archive_path, "w") as archive:
        archive.add(bundle, arcname="operatoros-docker-candidate", recursive=True)
    digest = sha256_file(archive_path)
    (output / "operatoros-docker-candidate.tar.sha256").write_text(
        f"{digest}  {archive_path.name}\n", encoding="utf-8"
    )
    return archive_path


def qualify(args: argparse.Namespace) -> int:
    report_path = Path(args.output_dir)
    source = os.environ.get("GITHUB_SHA", "")
    if not COMMIT.fullmatch(source) or run(["git", "rev-parse", "HEAD"]) != source:
        raise QualificationFailure("checkout_source_mismatch")
    for image in (args.api_image, args.rollback_image, args.caddy_image):
        if not IMAGE_REF.fullmatch(image):
            raise QualificationFailure("image_reference_invalid")

    report: dict[str, Any] = {
        "status": "FAIL",
        "source_commit": source,
        "stages": {},
        "events": [],
        "cleanup_verified": False,
    }
    output: Path | None = None
    private_root: Path | None = None
    project = ""
    api_container = ""
    caddy_container = ""
    data_dir: Path | None = None
    expected_schema = ""
    owned_images = [args.api_image, args.rollback_image, args.caddy_image]
    docker_context_verified = False
    cleanup_ok = True
    canonical_runtime_state: dict[str, Any] = {"owned": False}
    stage = "runner_preflight"
    started = time.monotonic()
    try:
        output, private_root = ensure_ci_root(report_path)
        docker_config = private_root / "docker-config"
        docker_config.mkdir(mode=0o700)
        write_private_file(docker_config / "config.json", "{}\n")
        os.environ["DOCKER_CONFIG"] = str(docker_config)
        os.environ["DOCKER_CONTEXT"] = "default"
        context_host = run(
            ["docker", "context", "inspect", "default", "--format", "{{.Endpoints.docker.Host}}"]
        )
        if context_host != "unix:///var/run/docker.sock":
            raise QualificationFailure("docker_context_not_local_hosted_runner")
        suffix = secrets.token_hex(6)
        project = f"operatoros-docker-{suffix}"
        api_container = f"opos-api-{suffix}"
        caddy_container = f"opos-caddy-{suffix}"
        assert_image_references_available(owned_images)
        cloudflared_container = f"opos-tunnel-{suffix}"
        if not project_resources(project, (api_container, caddy_container, cloudflared_container)):
            raise QualificationFailure("compose_project_already_exists")
        docker_context_verified = True
        work = private_root / "build"
        work.mkdir(mode=0o700)
        candidate_context = work / "candidate-source"
        rollback_context = work / "rollback-source"

        run(["bun", "scripts/podman-source-manifest.mjs", "assert-clean", str(ROOT)])
        manifest_path = output / "source-manifest.json"
        run(["bun", "scripts/podman-source-manifest.mjs", "write-manifest", str(ROOT), str(manifest_path)])
        source_manifest_sha = sha256_file(manifest_path)
        extract_commit(source, candidate_context, work)
        rollback_source = rollback_source_commit(source, os.environ.get("GITHUB_REF", ""))
        if not COMMIT.fullmatch(rollback_source):
            raise QualificationFailure("rollback_source_invalid")
        extract_commit(rollback_source, rollback_context, work)
        prepare_rollback_containerfile(candidate_context, rollback_context)

        stage = "candidate_api_build"
        run_logged(
            [
                "docker",
                "build",
                "--pull",
                "--platform=linux/amd64",
                "--file",
                "deploy/docker/Containerfile.api",
                "--build-arg",
                f"VCS_REF={source}",
                "--build-arg",
                f"SOURCE_TREE_SHA256={source_manifest_sha}",
                "--build-arg",
                "SOURCE_DIRTY=false",
                "--tag",
                args.api_image,
                ".",
            ],
            private_root / "api-build.log",
            cwd=candidate_context,
        )
        report["stages"]["docker_api_build"] = "PASS"
        if image_revision(args.api_image) != source:
            raise QualificationFailure("candidate_image_source_mismatch")
        api_id = image_id(args.api_image)
        stage = "application_image_contents"
        verify_application_image(args.api_image)
        report["stages"]["application_image_contents"] = "PASS"

        stage = "bun_sqlite_runtime_gate"
        runtime_raw = run(
            [sys.executable, "scripts/check-bun-sqlite-runtime.py", "--engine", "docker", args.api_image],
            timeout=75,
        )
        runtime = json.loads(runtime_raw)
        if runtime.get("status") != "PASS":
            raise QualificationFailure("docker_runtime_gate_failed")
        report["runtime"] = {
            key: runtime.get(key)
            for key in ("bun", "bunBinarySha256", "sqlite", "sqliteSourceId", "fts5", "findingStatus")
        }
        report["stages"]["bun_sqlite_runtime"] = "PASS"

        stage = "caddy_image_pull"
        run(["docker", "pull", "--platform=linux/amd64", CADDY_SOURCE_IMAGE], timeout=300)
        caddy_source_id = image_id(CADDY_SOURCE_IMAGE)
        report["stages"]["caddy_image_pull"] = "PASS"

        stage = "caddy_image_build"
        run_logged(
            caddy_build_command(args.caddy_image, source),
            private_root / "caddy-build.log",
            cwd=candidate_context,
        )
        caddy_id = image_id(args.caddy_image)
        if caddy_id == caddy_source_id:
            raise QualificationFailure("caddy_image_identity_mismatch")
        report["stages"]["caddy_image_build"] = "PASS"

        stage = "rollback_api_build"
        run_logged(
            [
                "docker",
                "build",
                "--pull",
                "--platform=linux/amd64",
                "--file",
                "deploy/docker/Containerfile.api",
                "--build-arg",
                f"VCS_REF={rollback_source}",
                "--build-arg",
                "SOURCE_TREE_SHA256=unknown",
                "--build-arg",
                "SOURCE_DIRTY=false",
                "--tag",
                args.rollback_image,
                ".",
            ],
            private_root / "rollback-build.log",
            cwd=rollback_context,
        )
        if image_revision(args.rollback_image) != rollback_source:
            raise QualificationFailure("rollback_image_source_mismatch")
        rollback_id = image_id(args.rollback_image)
        if rollback_id == api_id:
            raise QualificationFailure("rollback_image_not_distinct")
        report["rollback_fixture_commit"] = rollback_source
        report["stages"]["rollback_fixture_build"] = "PASS"

        image_archive = output / "docker-images.tar"
        run(["docker", "save", "--output", str(image_archive), args.api_image, args.caddy_image], timeout=300)
        report["docker_images_sha256"] = sha256_file(image_archive)
        image_identity = json.loads(
            run([
                sys.executable,
                str(ROOT / "scripts/docker-candidate-release.py"),
                "image-digests",
                str(image_archive),
                args.api_image,
                args.caddy_image,
            ])
        )
        if image_identity.get("status") != "PASS":
            raise QualificationFailure("docker_image_archive_identity_failed")
        image_config_digests = image_identity.get("config_digests")
        if not isinstance(image_config_digests, dict):
            raise QualificationFailure("docker_image_archive_identity_invalid")
        api_config_digest = image_config_digests.get(args.api_image)
        caddy_config_digest = image_config_digests.get(args.caddy_image)
        if not all(
            isinstance(digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
            for digest in (api_config_digest, caddy_config_digest)
        ):
            raise QualificationFailure("docker_image_archive_identity_invalid")

        stage = "synthetic_fixture_setup"
        data_dir = private_root / "data"
        deploy_dir = private_root / "deploy"
        data_dir.mkdir(mode=0o700)
        (data_dir / "backups").mkdir(mode=0o700)
        deploy_dir.mkdir(mode=0o700)
        caddy_data = deploy_dir / "caddy-data"
        caddy_config = deploy_dir / "caddy-config"
        caddy_data.mkdir(mode=0o700)
        caddy_config.mkdir(mode=0o700)
        write_private_file(deploy_dir / "cloudflared.token", "synthetic-profile-test-token\n")
        api_env = private_root / "api.env"
        auth_secret = secrets.token_urlsafe(48)
        backup_key = base64.b64encode(secrets.token_bytes(32)).decode("ascii")
        if auth_secret == backup_key:
            raise QualificationFailure("synthetic_secrets_not_distinct")
        write_private_file(api_env, synthetic_api_environment(auth_secret, backup_key))
        stage = "synthetic_database_creation"
        expected_schema = make_synthetic_database(data_dir)
        stage = "synthetic_database_initial_verification"
        report["synthetic_database"] = {
            "before": synthetic_database_status(data_dir, expected_schema),
        }
        stage = "synthetic_database_container_ownership"
        run(["sudo", "chown", "-R", "1000:1000", "--", str(data_dir)], timeout=30)
        stage = "synthetic_deploy_directory_ownership"
        run(["sudo", "chown", "-R", "1000:1000", "--", str(deploy_dir)], timeout=30)
        stage = "synthetic_shared_storage_permissions"
        prepare_synthetic_runtime_acls(data_dir, deploy_dir)
        validate_synthetic_runtime_storage(data_dir, deploy_dir)
        stage = "synthetic_database_post_ownership_verification"
        report["synthetic_database"]["after_container_ownership"] = synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )

        api_port = get_free_port()
        http_port = get_free_port()
        while http_port == api_port:
            http_port = get_free_port()
        override = private_root / "compose.override.yml"
        override.write_text(
            "services:\n"
            f"  operatoros-api:\n    container_name: {api_container}\n"
            f"  operatoros-caddy:\n    container_name: {caddy_container}\n"
            f"  operatoros-cloudflared:\n"
            f"    container_name: {cloudflared_container}\n"
            f"    image: {args.api_image}\n"
            "    pull_policy: never\n"
            "    entrypoint: [\"bun\"]\n"
            f"    command: [\"-e\", \"{TUNNEL_FIXTURE_COMMAND}\"]\n"
            "    networks:\n"
            "      operatoros-tunnel-egress:\n"
            "        gw_priority: 1\n"
            "      operatoros-tunnel-origin:\n"
            "        ipv4_address: ${OPERATOROS_CLOUDFLARED_PROXY_IP}\n",
            encoding="utf-8",
        )
        env_file = private_root / "compose.env"
        write_private_file(
            env_file,
            compose_environment(
                api_image=args.api_image,
                caddy_image=args.caddy_image,
                api_env=api_env,
                data_dir=data_dir,
                deploy_dir=deploy_dir,
                caddyfile=ROOT / "deploy/docker/Caddyfile",
                api_port=api_port,
                http_port=http_port,
            ),
        )
        stage = "compose_config"
        run(compose_command(project, env_file, override, "config", "--quiet"), timeout=30)
        report["stages"]["compose_config"] = "PASS"

        stage = "cloudflared_profile_compose_config"
        run(compose_command(project, env_file, override, "--profile", "cloudflare", "config", "--quiet"), timeout=30)
        report["stages"]["cloudflared_profile_compose_config"] = "PASS"

        stage = "compose_up"
        run(compose_command(project, env_file, override, "up", "--detach"), timeout=180)
        stage = "candidate_api_readiness"
        wait_ready(f"http://127.0.0.1:{http_port}/ready")
        stage = "candidate_route_verification"
        verify_routes(api_port)
        verify_routes(http_port)
        stage = "candidate_container_identity"
        running_id = run(["docker", "inspect", "--format", "{{.Image}}", api_container])
        if running_id != api_id:
            raise QualificationFailure("candidate_container_image_mismatch")
        stage = "candidate_synthetic_database_verification"
        report["synthetic_database"]["candidate"] = synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )
        report["stages"]["candidate_compose_deploy"] = "PASS"
        report["stages"]["health_readiness_spa_and_security_routes"] = "PASS"

        stage = "cloudflared_profile_startup"
        run(compose_command(project, env_file, override, "--profile", "cloudflare", "up", "--detach", "operatoros-cloudflared"), timeout=90)
        verify_proxy_networks(caddy_container, cloudflared_container, api_container)
        run(["docker", "exec", cloudflared_container, "bun", "-e", "const response = await fetch('http://operatoros-api:8090/health'); if (!response.ok) process.exit(1);"])
        report["stages"]["cloudflared_profile_startup_and_private_origin"] = "PASS"

        stage = "rollback_fixture_teardown"
        down = subprocess.run(
            compose_down_command(project, env_file, override),
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        if down.returncode != 0 or not project_resources(
            project, (api_container, caddy_container, cloudflared_container)
        ):
            raise QualificationFailure("candidate_compose_teardown_failed_before_rollback_check")

        stage = "rollback_compatibility_validation"
        database_before_rollback_check = root_sha256_file(data_dir / "operatoros.sqlite")
        rollback_disposition = validate_rollback_image_database(
            args.rollback_image, api_env, data_dir, expected_schema
        )
        database_after_rollback_check = root_sha256_file(data_dir / "operatoros.sqlite")
        if database_after_rollback_check != database_before_rollback_check:
            raise QualificationFailure("rollback_compatibility_check_mutated_database")
        report["rollback_fixture"] = {
            **rollback_disposition,
            "database_unchanged": True,
        }
        report["stages"]["rollback_compatibility_validation"] = "PASS"

        stage = "canonical_rollback_runtime_rehearsal"
        report["canonical_rollback"] = qualify_canonical_rollback_as_root(
            private_root=private_root,
            data_dir=data_dir,
            deploy_dir=deploy_dir,
            api_env=api_env,
            source=source,
            rollback_source=rollback_source,
            expected_schema=expected_schema,
            rollback_schema=rollback_disposition["schema"],
            api_image=args.api_image,
            rollback_image=args.rollback_image,
            caddy_image=args.caddy_image,
            candidate_context=candidate_context,
            rollback_context=rollback_context,
            runtime_state=canonical_runtime_state,
        )
        report["stages"]["canonical_rollback_runtime_rehearsal"] = "PASS"

        report["events"].append({"stage": "compose_rehearsal", "status": "PASS"})
    except (QualificationFailure, OSError, subprocess.TimeoutExpired, tarfile.TarError, json.JSONDecodeError) as error:
        record_qualification_failure(report, stage, error, canonical_runtime_state)
        if isinstance(error, QualificationFailure) and error.details is not None:
            report["failure_details"] = error.details
        if stage in {
            "compose_up",
            "candidate_api_readiness",
        } and api_container:
            report["compose_diagnostics"] = {
                "api": container_diagnostics(api_container),
                "caddy": container_diagnostics(caddy_container),
                "cloudflared": container_diagnostics(cloudflared_container),
            }
            if data_dir is not None and expected_schema:
                try:
                    report["synthetic_database"]["at_failure"] = synthetic_database_status(
                        data_dir, expected_schema, as_root=True
                    )
                except QualificationFailure as diagnostic_error:
                    report["synthetic_database"]["at_failure"] = {"status": diagnostic_error.code}
    finally:
        cleanup_details: dict[str, Any] = {}
        if project:
            compose_env = private_root / "compose.env" if private_root else Path()
            override = private_root / "compose.override.yml" if private_root else Path()
            if private_root and compose_env.is_file() and override.is_file():
                try:
                    down = subprocess.run(
                        compose_down_command(project, compose_env, override),
                        capture_output=True,
                        text=True,
                        check=False,
                        timeout=60,
                    )
                    cleanup_details["compose_down_exit_code"] = down.returncode
                except (OSError, subprocess.TimeoutExpired):
                    cleanup_details["compose_down_exit_code"] = None
            else:
                cleanup_details["compose_down_exit_code"] = None
            cleanup_details["project_resources_absent"] = project_resources(
                project, (api_container, caddy_container, cloudflared_container)
            )
        else:
            cleanup_details["project_resources_absent"] = True

        if canonical_runtime_state.get("owned") is True:
            canonical_compose_env = Path(str(canonical_runtime_state["compose_env"]))
            canonical_compose_file = Path(str(canonical_runtime_state["compose_file"]))
            try:
                canonical_down = run_as_ci_root(
                    [
                        "docker",
                        "compose",
                        "--project-name",
                        "operatoros",
                        "--profile",
                        "local",
                        "--env-file",
                        str(canonical_compose_env),
                        "--file",
                        str(canonical_compose_file),
                        "down",
                        "--remove-orphans",
                        "--timeout",
                        "20",
                    ],
                    timeout=60,
                )
                cleanup_details["canonical_rollback_compose_down_exit_code"] = canonical_down.returncode
            except (OSError, subprocess.TimeoutExpired, QualificationFailure):
                cleanup_details["canonical_rollback_compose_down_exit_code"] = None
            cleanup_details["canonical_rollback_project_resources_absent"] = project_resources(
                "operatoros", ("operatoros-api", "operatoros-caddy")
            )

        if (
            cleanup_details["project_resources_absent"] is True
            and cleanup_details.get("canonical_rollback_project_resources_absent", True) is True
            and docker_context_verified
        ):
            cleanup_details["owned_images_absent"] = remove_owned_images(owned_images)
        elif docker_context_verified:
            cleanup_details["owned_images_absent"] = None
        else:
            cleanup_details["owned_images_absent"] = True

        if (
            cleanup_details["project_resources_absent"] is True
            and cleanup_details.get("canonical_rollback_project_resources_absent", True) is True
            and cleanup_details["owned_images_absent"] is True
            and private_root is not None
        ):
            cleanup_details["private_root_removed"] = remove_private_root(private_root)
        elif private_root is None:
            cleanup_details["private_root_removed"] = True
        else:
            cleanup_details["private_root_removed"] = False
        cleanup_ok = record_cleanup_result(report, cleanup_details)

    report["duration_seconds"] = round(time.monotonic() - started, 2)
    if not cleanup_ok:
        report["status"] = "FAIL"
    elif report.get("failure_code"):
        report["status"] = "FAIL"
    else:
        report["status"] = "PASS"

    if output is not None:
        (output / "compose-rehearsal.json").write_text(
            json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
    if report["status"] != "PASS":
        return 1

    try:
        report["failure_stage"] = "release_artifact_packaging"
        archive = create_bundle(
            output,
            source=source,
            rollback_source=report["rollback_fixture_commit"],
            api_image=args.api_image,
            api_config_digest=api_config_digest,
            caddy_image=args.caddy_image,
            caddy_config_digest=caddy_config_digest,
            runtime=runtime,
        )
        report["artifact"] = {
            "name": archive.name,
            "sha256": sha256_file(archive),
            "registry_independent": True,
            "attestation_subject": archive.name,
        }
        report.pop("failure_stage", None)
        (output / "compose-rehearsal.json").write_text(
            json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        return 0
    except (OSError, tarfile.TarError, QualificationFailure) as error:
        report["status"] = "FAIL"
        report["failure_code"] = error.code if isinstance(error, QualificationFailure) else "artifact_packaging_failed"
        (output / "compose-rehearsal.json").write_text(
            json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        return 1


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        argv = sys.argv[1:]
    if argv[:1] == ["--canonical-rollback-worker"]:
        if len(argv) != 2:
            return 2
        worker_report = canonical_rollback_worker(argv[1])
        print(json.dumps(worker_report, sort_keys=True))
        return 0 if worker_report.get("status") == "PASS" else 1

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--api-image", required=True)
    parser.add_argument("--rollback-image", required=True)
    parser.add_argument("--caddy-image", required=True)
    args = parser.parse_args(argv)
    try:
        return qualify(args)
    except (QualificationFailure, OSError, subprocess.TimeoutExpired):
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
