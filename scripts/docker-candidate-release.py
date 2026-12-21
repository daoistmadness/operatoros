#!/usr/bin/env python3
"""Bind security reports to the Docker candidate archive and verify consumers."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import stat
import subprocess
import sys
import tarfile
import tempfile
from typing import Any, Callable
import uuid

ROOT = Path(__file__).resolve().parents[1]
BUNDLE_ROOT = "operatoros-docker-candidate"
REPORT_PATHS = {
    "api": ("security/api.scan.json", "security/api.sbom.cdx.json"),
    "caddy": ("security/caddy.scan.json", "security/caddy.sbom.cdx.json"),
}
SOURCE_SHA = re.compile(r"[0-9a-f]{40}")


def load_module(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError("required release helper could not be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


release_bundle = load_module("release_bundle", ROOT / "scripts/release-bundle.py")
qualification = load_module(
    "docker_candidate_qualification", ROOT / "scripts/docker-candidate-qualification.py"
)
SCANNER = release_bundle.SCANNER
DB_DOWNLOAD_MAX_AGE = timedelta(hours=2)
CLOCK_SKEW = timedelta(minutes=5)
PROVENANCE_REPOSITORY = "daoistmadness/operatoros"
PROVENANCE_WORKFLOW = "daoistmadness/operatoros/.github/workflows/ci.yml"
PROVENANCE_MAX_SIDECAR_BYTES = 64 * 1024 * 1024


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ensure_private_diagnostics(candidate_root: Path) -> Path:
    path = candidate_root / "release-diagnostics"
    if path.is_symlink():
        raise ValueError("release diagnostics path must not be a symlink")
    if path.exists():
        metadata = path.lstat()
        if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid():
            raise ValueError("release diagnostics path is not owned by the runner")
    else:
        path.mkdir(mode=0o700)
    path.chmod(0o700)
    return path


def write_private_report(directory: Path, name: str, data: bytes) -> Path:
    if directory.is_symlink():
        raise ValueError("scheduled scan report directory must not be a symlink")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    metadata = directory.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid():
        raise ValueError("scheduled scan report directory is not owned by the runner")
    directory.chmod(0o700)
    target = directory / name
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(data)
    return target


def safe_relative(name: str) -> PurePosixPath:
    path = PurePosixPath(name)
    if path.is_absolute() or not path.parts or ".." in path.parts or "\\" in name:
        raise ValueError("archive contains an unsafe path")
    return path


def read_tar_files(data: bytes, *, root: str | None = None) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for member in archive.getmembers():
            path = safe_relative(member.name)
            if not (member.isfile() or member.isdir()):
                raise ValueError("archive contains a non-regular member")
            if root is not None:
                if not path.parts or path.parts[0] != root:
                    raise ValueError("candidate archive has an unexpected root")
                path = PurePosixPath(*path.parts[1:])
                if not path.parts:
                    continue
            if member.isdir():
                continue
            key = path.as_posix()
            if key in files:
                raise ValueError("archive contains duplicate members")
            source = archive.extractfile(member)
            if source is None:
                raise ValueError("archive member could not be read")
            files[key] = source.read()
    return files


def read_candidate(archive_path: Path) -> dict[str, bytes]:
    return read_tar_files(archive_path.read_bytes(), root=BUNDLE_ROOT)


def docker_image_entries(archive_data: bytes, expected_refs: set[str]) -> dict[str, tuple[dict[str, Any], str]]:
    files = read_tar_files(archive_data)
    try:
        entries = json.loads(files["manifest.json"])
    except (KeyError, json.JSONDecodeError) as error:
        raise ValueError("Docker image archive has no valid manifest") from error
    if not isinstance(entries, list) or len(entries) != len(expected_refs):
        raise ValueError("Docker image archive does not contain the expected image count")
    result: dict[str, tuple[dict[str, Any], str]] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("Docker image manifest entry is malformed")
        tags = entry.get("RepoTags")
        config_name = entry.get("Config")
        layers = entry.get("Layers")
        if (
            not isinstance(tags, list)
            or len(tags) != 1
            or not isinstance(tags[0], str)
            or not isinstance(config_name, str)
            or not isinstance(layers, list)
            or not layers
            or any(not isinstance(layer, str) for layer in layers)
        ):
            raise ValueError("Docker image manifest entry is incomplete")
        reference = tags[0]
        config_path = safe_relative(config_name).as_posix()
        layer_paths = [safe_relative(layer).as_posix() for layer in layers]
        if reference in result or config_path not in files or any(path not in files for path in layer_paths):
            raise ValueError("Docker image archive has duplicate or missing image data")
        config_digest = "sha256:" + sha256(files[config_path])
        result[reference] = (entry, config_digest)
    if set(result) != expected_refs:
        raise ValueError("Docker image archive references do not match the release manifest")
    return result


def verify_docker_image_identities(
    archive_data: bytes, api: dict[str, Any], caddy: dict[str, Any]
) -> dict[str, tuple[dict[str, Any], str]]:
    images = docker_image_entries(archive_data, {api["reference"], caddy["reference"]})
    if images[api["reference"]][1] != api["config_digest"]:
        raise ValueError("API image config digest does not match the archive")
    if images[caddy["reference"]][1] != caddy["config_digest"]:
        raise ValueError("Caddy image config digest does not match the archive")
    return images


def image_tar(archive_data: bytes, entry: dict[str, Any]) -> bytes:
    files = read_tar_files(archive_data)
    names = [entry["Config"], *entry["Layers"]]
    selected: dict[str, bytes] = {}
    for name in names:
        path = safe_relative(name).as_posix()
        if path not in files or path in selected:
            raise ValueError("Docker image archive member is missing or duplicated")
        selected[path] = files[path]
    manifest = json.dumps([entry], separators=(",", ":")).encode() + b"\n"
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.PAX_FORMAT) as archive:
        for name, content in [("manifest.json", manifest), *sorted(selected.items())]:
            member = tarfile.TarInfo(name)
            member.size = len(content)
            member.mode = 0o644
            member.mtime = 0
            archive.addfile(member, io.BytesIO(content))
    return output.getvalue()


def validate_manifest(files: dict[str, bytes], source_sha: str, *, require_security: bool) -> dict[str, Any]:
    if not SOURCE_SHA.fullmatch(source_sha):
        raise ValueError("source SHA must be a full commit ID")
    try:
        manifest = json.loads(files["manifest.json"])
    except (KeyError, json.JSONDecodeError) as error:
        raise ValueError("candidate manifest is missing or malformed") from error
    if not isinstance(manifest, dict):
        raise ValueError("candidate manifest has an invalid document shape")
    runtime = manifest.get("runtime")
    if (
        manifest.get("schema_version") != 1
        or manifest.get("source_commit") != source_sha
        or manifest.get("api_credentials") != "not included; examples only"
        or not isinstance(runtime, dict)
        or runtime.get("bun") != "1.4.5"
        or runtime.get("sqlite") != "3.54.1"
        or runtime.get("finding_status") != "RESOLVED_BY_FIXED_VERSION"
    ):
        raise ValueError("candidate source, credential, or runtime identity mismatch")
    for path in files:
        safe_relative(path)
        lowered = path.casefold()
        basename = PurePosixPath(lowered).name
        if (
            lowered.endswith((".sqlite", ".sqlite3", ".db"))
            or basename in {"api.env", "compose.env", ".env"}
            or (basename.startswith(".env.") and basename != ".env.example")
        ):
            raise ValueError("candidate includes a private environment or database file")
    required = {
        "docker-images.tar",
        "compose.env.example",
        "deploy/docker/docker-compose.yml",
        "deploy/docker/Caddyfile",
        "deploy/docker/api.env.example",
    }
    if not required.issubset(files):
        raise ValueError("candidate is missing a required deployment file")
    if any(path == "client" or path.startswith("client/") for path in files):
        raise ValueError("candidate must not contain a separate static client bundle")
    caddyfile = files["deploy/docker/Caddyfile"].decode("utf-8")
    if "reverse_proxy operatoros-api:8090" not in caddyfile or "/srv/operatoros" in caddyfile:
        raise ValueError("Caddy must proxy all application traffic without a separate web root")
    compose = files["deploy/docker/docker-compose.yml"].decode("utf-8")
    if "OPERATOROS_WEB_ROOT" in compose or "/srv/operatoros/current/client" in compose:
        raise ValueError("Compose must not mount a separate static client directory")
    if "OPERATOROS_FRONTEND_DIR=/app/apps/web/build/client" not in compose:
        raise ValueError("Compose must serve the frontend included in the application image")
    api = manifest.get("api_image")
    caddy = manifest.get("caddy_image")
    if (
        not isinstance(api, dict)
        or not isinstance(caddy, dict)
        or not isinstance(api.get("reference"), str)
        or not isinstance(caddy.get("reference"), str)
        or caddy.get("source_reference") != qualification.CADDY_SOURCE_IMAGE
        or not re.fullmatch(r"sha256:[0-9a-f]{64}", str(api.get("config_digest", "")))
        or not re.fullmatch(r"sha256:[0-9a-f]{64}", str(caddy.get("config_digest", "")))
    ):
        raise ValueError("candidate image identity is malformed")
    images = verify_docker_image_identities(files["docker-images.tar"], api, caddy)
    api_config = json.loads(
        read_tar_files(files["docker-images.tar"])[images[api["reference"]][0]["Config"]]
    )
    image_config = api_config.get("config") if isinstance(api_config, dict) else None
    labels = image_config.get("Labels") if isinstance(image_config, dict) else None
    if not isinstance(labels, dict) or labels.get("org.opencontainers.image.revision") != source_sha:
        raise ValueError("API image revision does not match the candidate source")
    if (
        image_config.get("User") != "1001:1000"
        or not isinstance(image_config.get("Env"), list)
        or "OPERATOROS_FRONTEND_DIR=/app/apps/web/build/client" not in image_config["Env"]
    ):
        raise ValueError("application image runtime identity or frontend path is invalid")
    listed_files = manifest.get("files")
    expected_paths = set(files) - {"manifest.json"}
    if require_security:
        if not isinstance(manifest.get("security_evidence"), dict):
            raise ValueError("Docker image security evidence is missing")
    elif manifest.get("security_evidence") is not None:
        raise ValueError("base candidate unexpectedly contains security evidence")
    if not isinstance(listed_files, list):
        raise ValueError("candidate file inventory is malformed")
    observed: set[str] = set()
    for item in listed_files:
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("path"), str)
            or not isinstance(item.get("size"), int)
            or not isinstance(item.get("sha256"), str)
        ):
            raise ValueError("candidate file inventory entry is malformed")
        path = safe_relative(item["path"]).as_posix()
        if path in observed or path not in files or path == "manifest.json":
            raise ValueError("candidate file inventory has an unexpected path")
        if item["size"] != len(files[path]) or item["sha256"] != sha256(files[path]):
            raise ValueError("candidate file inventory hash mismatch")
        observed.add(path)
    if observed != expected_paths:
        raise ValueError("candidate file inventory does not cover the archive")
    return manifest


def validate_security_reports(
    files: dict[str, bytes], manifest: dict[str, Any], *, require_fresh_database: bool = True
) -> None:
    evidence = manifest.get("security_evidence")
    scanner = evidence.get("scanner") if isinstance(evidence, dict) else None
    if not isinstance(scanner, dict) or scanner.get("image") != SCANNER:
        raise ValueError("candidate scanner identity is missing or not pinned")
    scanner_version = scanner.get("version")
    if not isinstance(scanner_version, str) or not scanner_version.strip():
        raise ValueError("candidate scanner version is missing")
    database = evidence.get("vulnerability_database")
    if require_fresh_database:
        if not isinstance(database, dict):
            raise ValueError("candidate vulnerability database evidence is missing")
        validate_vulnerability_database(database)
    image_evidence = evidence.get("images")
    if not isinstance(image_evidence, dict) or set(image_evidence) != {"api", "caddy"}:
        raise ValueError("candidate image security evidence is incomplete")
    for role in ("api", "caddy"):
        record = image_evidence[role]
        image_manifest = manifest["api_image" if role == "api" else "caddy_image"]
        if (
            not isinstance(record, dict)
            or record.get("reference") != image_manifest["reference"]
            or record.get("config_digest") != image_manifest["config_digest"]
        ):
            raise ValueError("security report image identity mismatch")
        scan_path, sbom_path = REPORT_PATHS[role]
        if record.get("scan_path") != scan_path or record.get("sbom_path") != sbom_path:
            raise ValueError("security report path is unexpected")
        for key, path in (("scan_sha256", scan_path), ("sbom_sha256", sbom_path)):
            if record.get(key) != sha256(files.get(path, b"")) or path not in files:
                raise ValueError("security report hash mismatch")
        try:
            scan = json.loads(files[scan_path])
            sbom = json.loads(files[sbom_path])
        except (KeyError, json.JSONDecodeError) as error:
            raise ValueError("security report is missing or malformed") from error
        if not isinstance(scan, dict) or not isinstance(sbom, dict):
            raise ValueError("security report has an invalid document shape")
        scan_metadata = scan.get("Metadata")
        if not isinstance(scan_metadata, dict) or scan_metadata.get("ImageID") != image_manifest["config_digest"]:
            raise ValueError("Trivy scan image identity mismatch")
        release_bundle.reject_unresolved_high_critical_findings(scan)
        metadata = sbom.get("metadata")
        component = metadata.get("component") if isinstance(metadata, dict) else None
        properties = component.get("properties", []) if isinstance(component, dict) else []
        if not isinstance(properties, list):
            raise ValueError("CycloneDX image identity is malformed")
        image_ids = [
            item.get("value") for item in properties
            if isinstance(item, dict) and item.get("name") == "aquasecurity:trivy:ImageID"
        ]
        if sbom.get("bomFormat") != "CycloneDX" or image_ids != [image_manifest["config_digest"]]:
            raise ValueError("CycloneDX image identity mismatch")


def run_trivy(
    role: str, input_path: Path, reports: Path, cache: Path, candidate_root: Path
) -> tuple[bytes, bytes]:
    reports.mkdir(mode=0o700, parents=True, exist_ok=True)
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    reports.chmod(0o700)
    cache.chmod(0o700)
    uid_gid = f"{os.getuid()}:{os.getgid()}"
    outputs = []
    pkg_args = ["--pkg-types", "os"] if role == "caddy" else []
    for format_name, filename in (("json", "scan.json"), ("cyclonedx", "sbom.cdx.json")):
        command = [
            "docker", "run", "--rm", "--user", uid_gid,
            "-e", "TRIVY_CACHE_DIR=/trivy-cache", "-e", "HOME=/tmp",
            "-v", f"{input_path}:/image.tar:ro",
            "-v", f"{reports}:/reports:rw",
            "-v", f"{cache}:/trivy-cache:rw",
            SCANNER, "image", "--input", "/image.tar", "--scanners", "vuln",
            "--skip-db-update", *pkg_args,
            "--format", format_name, "--output", f"/reports/{filename}",
        ]
        try:
            completed = subprocess.run(command, capture_output=True, text=True, check=False, timeout=900)
        except subprocess.TimeoutExpired as error:
            diagnostics = ensure_private_diagnostics(candidate_root)
            (diagnostics / f"{role}-scan-timeout.log").write_text(
                "pinned Trivy image scan exceeded its 900-second timeout\n", encoding="utf-8"
            )
            raise ValueError(f"pinned Trivy scan timed out for {role}") from error
        if completed.returncode != 0:
            diagnostics = ensure_private_diagnostics(candidate_root)
            diagnostic = diagnostics / f"{role}-{filename}.log"
            diagnostic.write_text((completed.stdout + "\n" + completed.stderr)[-16_384:], encoding="utf-8")
            raise ValueError("pinned Trivy scan failed for a Docker image archive")
        result = reports / filename
        if not result.is_file() or result.is_symlink():
            raise ValueError("pinned Trivy scan did not produce its report")
        outputs.append(result.read_bytes())
    return outputs[0], outputs[1]


def parse_timestamp(value: Any, field: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise ValueError(f"Trivy vulnerability database {field} is missing")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"Trivy vulnerability database {field} is malformed") from error
    if parsed.tzinfo is None:
        raise ValueError(f"Trivy vulnerability database {field} must include a timezone")
    return parsed.astimezone(timezone.utc)


def normalize_vulnerability_database(metadata: dict[str, Any], *, checked_at: datetime | None = None) -> dict[str, Any]:
    version = metadata.get("Version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise ValueError("Trivy vulnerability database version is missing or invalid")
    checked = checked_at or datetime.now(timezone.utc)
    normalized = {
        "version": version,
        "updated_at": parse_timestamp(metadata.get("UpdatedAt"), "UpdatedAt").isoformat().replace("+00:00", "Z"),
        "next_update": parse_timestamp(metadata.get("NextUpdate"), "NextUpdate").isoformat().replace("+00:00", "Z"),
        "downloaded_at": parse_timestamp(metadata.get("DownloadedAt"), "DownloadedAt").isoformat().replace("+00:00", "Z"),
        "checked_at": checked.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    validate_vulnerability_database(normalized)
    return normalized


def validate_vulnerability_database(database: dict[str, Any], *, require_current: bool = True) -> None:
    version = database.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise ValueError("Trivy vulnerability database version is missing or invalid")
    updated_at = parse_timestamp(database.get("updated_at"), "UpdatedAt")
    next_update = parse_timestamp(database.get("next_update"), "NextUpdate")
    downloaded_at = parse_timestamp(database.get("downloaded_at"), "DownloadedAt")
    checked_at = parse_timestamp(database.get("checked_at"), "checked_at")
    if updated_at > downloaded_at + CLOCK_SKEW:
        raise ValueError("Trivy vulnerability database update time is inconsistent")
    if downloaded_at > checked_at + CLOCK_SKEW:
        raise ValueError("Trivy vulnerability database download time is in the future")
    if checked_at - downloaded_at > DB_DOWNLOAD_MAX_AGE:
        raise ValueError("Trivy vulnerability database download is stale")
    if next_update <= checked_at:
        raise ValueError("Trivy vulnerability database is past its next-update deadline")
    if require_current:
        now = datetime.now(timezone.utc)
        if now - downloaded_at > DB_DOWNLOAD_MAX_AGE:
            raise ValueError("Trivy vulnerability database is stale at candidate verification")
        if next_update <= now:
            raise ValueError("Trivy vulnerability database expired before candidate verification")


def refresh_vulnerability_database(cache: Path, candidate_root: Path) -> dict[str, Any]:
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    cache.chmod(0o700)
    uid_gid = f"{os.getuid()}:{os.getgid()}"
    command = [
        "docker", "run", "--rm", "--user", uid_gid,
        "-e", "TRIVY_CACHE_DIR=/trivy-cache", "-e", "HOME=/tmp",
        "-v", f"{cache}:/trivy-cache:rw",
        SCANNER, "image", "--download-db-only",
    ]
    try:
        completed = subprocess.run(command, capture_output=True, text=True, check=False, timeout=900)
    except subprocess.TimeoutExpired as error:
        diagnostics = ensure_private_diagnostics(candidate_root)
        (diagnostics / "trivy-db-timeout.log").write_text(
            "pinned Trivy vulnerability database refresh exceeded its 900-second timeout\n", encoding="utf-8"
        )
        raise ValueError("pinned Trivy vulnerability database refresh timed out") from error
    if completed.returncode != 0:
        diagnostics = ensure_private_diagnostics(candidate_root)
        (diagnostics / "trivy-db-refresh.log").write_text(
            (completed.stdout + "\n" + completed.stderr)[-16_384:], encoding="utf-8"
        )
        raise ValueError("pinned Trivy vulnerability database refresh failed")
    metadata_path = cache / "db" / "metadata.json"
    if metadata_path.is_symlink() or not metadata_path.is_file():
        raise ValueError("pinned Trivy did not produce vulnerability database metadata")
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ValueError("pinned Trivy vulnerability database metadata is malformed") from error
    if not isinstance(metadata, dict):
        raise ValueError("pinned Trivy vulnerability database metadata has an invalid shape")
    return normalize_vulnerability_database(metadata)


def collect_security_evidence(
    files: dict[str, bytes], manifest: dict[str, Any], source_sha: str,
    scanner_version: str,
    vulnerability_database: dict[str, Any],
    scan: Callable[[str, bytes, str], tuple[bytes, bytes]],
) -> tuple[dict[str, bytes], dict[str, Any]]:
    api = manifest["api_image"]
    caddy = manifest["caddy_image"]
    images = docker_image_entries(files["docker-images.tar"], {api["reference"], caddy["reference"]})
    new_files = dict(files)
    image_evidence: dict[str, Any] = {}
    for role, image in (("api", api), ("caddy", caddy)):
        entry, config_digest = images[image["reference"]]
        if config_digest != image["config_digest"]:
            raise ValueError("candidate config digest changed before scanning")
        image_archive = image_tar(files["docker-images.tar"], entry)
        scan_bytes, sbom_bytes = scan(role, image_archive, config_digest)
        scan_path, sbom_path = REPORT_PATHS[role]
        new_files[scan_path] = scan_bytes
        new_files[sbom_path] = sbom_bytes
        image_evidence[role] = {
            "reference": image["reference"],
            "config_digest": config_digest,
            "scan_path": scan_path,
            "scan_sha256": sha256(scan_bytes),
            "sbom_path": sbom_path,
            "sbom_sha256": sha256(sbom_bytes),
        }
    updated_manifest = dict(manifest)
    updated_manifest["files"] = [
        {"path": name, "size": len(data), "sha256": sha256(data)}
        for name, data in sorted(new_files.items())
        if name != "manifest.json"
    ]
    updated_manifest["security_evidence"] = {
        "scanner": {"image": SCANNER, "version": scanner_version.strip()},
        "vulnerability_database": vulnerability_database,
        "source_commit": source_sha,
        "images": image_evidence,
    }
    new_files["manifest.json"] = (json.dumps(updated_manifest, indent=2, sort_keys=True) + "\n").encode()
    validate_manifest(new_files, source_sha, require_security=True)
    validate_security_reports(new_files, updated_manifest)
    return new_files, updated_manifest


def verify_archive(
    path: Path, source_sha: str, *, require_fresh_database: bool = True
) -> tuple[dict[str, bytes], dict[str, Any], str]:
    if path.is_symlink() or not path.is_file():
        raise ValueError("candidate archive is not a regular file")
    data = path.read_bytes()
    digest = sha256(data)
    checksum_path = path.with_suffix(path.suffix + ".sha256")
    expected_sidecar = f"{digest}  {path.name}\n"
    if checksum_path.is_symlink() or not checksum_path.is_file() or checksum_path.read_text(encoding="utf-8") != expected_sidecar:
        raise ValueError("candidate archive checksum sidecar mismatch")
    files = read_candidate(path)
    manifest = validate_manifest(files, source_sha, require_security=True)
    validate_security_reports(files, manifest, require_fresh_database=require_fresh_database)
    if manifest.get("security_evidence", {}).get("source_commit") != source_sha:
        raise ValueError("security evidence source does not match the candidate")
    return files, manifest, digest


def verify_attestation(path: Path, source_sha: str) -> dict[str, Any]:
    if not SOURCE_SHA.fullmatch(source_sha):
        raise ValueError("source SHA must be a full commit ID")
    if path.is_symlink() or not path.is_file():
        raise ValueError("candidate archive is not a regular file")

    bundle = path.with_name(path.name + ".attestation.jsonl")
    trusted_root = path.with_name(path.name + ".trusted-root.jsonl")
    for sidecar, label in ((bundle, "attestation bundle"), (trusted_root, "trusted root")):
        try:
            metadata = sidecar.lstat()
        except FileNotFoundError as error:
            raise ValueError(f"candidate provenance {label} is missing") from error
        if (
            not stat.S_ISREG(metadata.st_mode)
            or metadata.st_size <= 0
            or metadata.st_size > PROVENANCE_MAX_SIDECAR_BYTES
        ):
            raise ValueError(f"candidate provenance {label} is not a bounded regular file")

    archive_digest = sha256(path.read_bytes())
    command = [
        "gh", "attestation", "verify", str(path),
        "--repo", PROVENANCE_REPOSITORY,
        "--signer-workflow", PROVENANCE_WORKFLOW,
        "--signer-digest", source_sha,
        "--source-ref", "refs/heads/main",
        "--source-digest", source_sha,
        "--cert-oidc-issuer", "https://token.actions.githubusercontent.com",
        "--deny-self-hosted-runners",
        "--bundle", str(bundle),
        "--custom-trusted-root", str(trusted_root),
    ]
    environment = os.environ.copy()
    for credential_name in ("GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN"):
        environment.pop(credential_name, None)
    result = subprocess.run(
        command, capture_output=True, text=True, check=False, timeout=120, env=environment
    )
    if result.returncode != 0:
        raise ValueError("GitHub provenance verification failed")
    return {
        "source_commit": source_sha,
        "archive_sha256": archive_digest,
        "attestation_bundle_sha256": sha256(bundle.read_bytes()),
        "trusted_root_sha256": sha256(trusted_root.read_bytes()),
        "verification": "offline GitHub artifact attestation",
    }


def write_archive(path: Path, files: dict[str, bytes]) -> None:
    directory_names: set[str] = {BUNDLE_ROOT}
    for name in files:
        relative = safe_relative(name)
        parents = PurePosixPath(BUNDLE_ROOT, *relative.parts).parents
        directory_names.update(parent.as_posix() for parent in parents if parent.as_posix() != ".")
    temporary = path.with_suffix(path.suffix + ".candidate")
    with temporary.open("wb") as output:
        with tarfile.open(fileobj=output, mode="w", format=tarfile.PAX_FORMAT) as archive:
            for name in sorted(directory_names, key=lambda item: (item.count("/"), item)):
                entry = tarfile.TarInfo(name + "/")
                entry.type = tarfile.DIRTYPE
                entry.mode = 0o755
                entry.mtime = 0
                archive.addfile(entry)
            for name, data in sorted(files.items()):
                entry = tarfile.TarInfo(f"{BUNDLE_ROOT}/{name}")
                entry.size = len(data)
                entry.mode = 0o644
                entry.mtime = 0
                archive.addfile(entry, io.BytesIO(data))
    temporary.replace(path)
    checksum = path.with_suffix(path.suffix + ".sha256")
    checksum.write_text(f"{sha256(path.read_bytes())}  {path.name}\n", encoding="utf-8")


def finalize(path: Path, source_sha: str, report_path: Path | None = None) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file():
        raise ValueError("base Docker candidate archive is not a regular file")
    report: dict[str, Any] | None = None
    if report_path is not None:
        if report_path.is_symlink() or not report_path.is_file() or report_path.parent.resolve(strict=True) != path.parent.resolve(strict=True):
            raise ValueError("sanitized rehearsal report path is not owned by the candidate output")
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if not isinstance(report, dict) or not isinstance(report.get("artifact"), dict):
            raise ValueError("sanitized rehearsal report has an invalid shape")
    base_data = path.read_bytes()
    checksum_path = path.with_suffix(path.suffix + ".sha256")
    if checksum_path.is_symlink() or not checksum_path.is_file() or sha256(base_data) + "  " + path.name + "\n" != checksum_path.read_text(encoding="utf-8"):
        raise ValueError("base Docker candidate checksum mismatch")
    files = read_candidate(path)
    manifest = validate_manifest(files, source_sha, require_security=False)
    scanner = subprocess.run(
        ["docker", "run", "--rm", SCANNER, "--version"],
        capture_output=True, text=True, check=False, timeout=120,
    )
    if scanner.returncode != 0 or not scanner.stdout.strip():
        diagnostics = ensure_private_diagnostics(path.parent)
        (diagnostics / "trivy-version.log").write_text(
            (scanner.stdout + "\n" + scanner.stderr)[-16_384:], encoding="utf-8"
        )
        raise ValueError("pinned Trivy scanner did not report its version")
    with tempfile.TemporaryDirectory(prefix="operatoros-docker-scan.", dir=path.parent) as temporary:
        scan_root = Path(temporary)
        cache = scan_root / "cache"
        vulnerability_database = refresh_vulnerability_database(cache, path.parent)

        def scan_image(role: str, image_archive: bytes, expected_digest: str) -> tuple[bytes, bytes]:
            input_path = scan_root / f"{role}.docker.tar"
            input_path.write_bytes(image_archive)
            report_dir = scan_root / role
            scan_bytes, sbom_bytes = run_trivy(role, input_path, report_dir, cache, path.parent)
            try:
                release_bundle.security_reports(report_dir, {"image_id": expected_digest})
            except ValueError as error:
                diagnostics = ensure_private_diagnostics(path.parent)
                (diagnostics / f"{role}-scan.json").write_bytes(scan_bytes)
                (diagnostics / f"{role}-sbom.cdx.json").write_bytes(sbom_bytes)
                (diagnostics / f"{role}-policy-failure.txt").write_text(
                    str(error)[:16_384] + "\n", encoding="utf-8"
                )
                raise
            return scan_bytes, sbom_bytes

        final_files, _ = collect_security_evidence(
            files, manifest, source_sha, scanner.stdout, vulnerability_database, scan_image
        )
    write_archive(path, final_files)
    _verified_files, checked_manifest, archive_sha256 = verify_archive(path, source_sha)
    if report is not None and report_path is not None:
        report["artifact"]["sha256"] = archive_sha256
        report["security_evidence"] = {
            "scanner": checked_manifest["security_evidence"]["scanner"],
            "vulnerability_database": checked_manifest["security_evidence"]["vulnerability_database"],
            "images": {
                role: {
                    "config_digest": item["config_digest"],
                    "scan_sha256": item["scan_sha256"],
                    "sbom_sha256": item["sbom_sha256"],
                }
                for role, item in checked_manifest["security_evidence"]["images"].items()
            },
        }
        report_temporary = report_path.with_suffix(report_path.suffix + ".candidate")
        report_temporary.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        report_temporary.replace(report_path)
    return {
        "source_commit": source_sha,
        "archive_sha256": archive_sha256,
        "scanner": checked_manifest["security_evidence"]["scanner"],
        "vulnerability_database": checked_manifest["security_evidence"]["vulnerability_database"],
        "images": checked_manifest["security_evidence"]["images"],
    }


def rescan_archive(path: Path, source_sha: str, report_path: Path) -> dict[str, Any]:
    report: dict[str, Any] = {
        "status": "FAIL",
        "source_commit": source_sha,
        "deployed_artifact": {
            "digest": "UNKNOWN",
            "reason": "No recorded deployed digest is available without production access.",
        },
    }
    try:
        files, manifest, archive_digest = verify_archive(path, source_sha, require_fresh_database=False)
        report["archive_sha256"] = archive_digest
        scanner = subprocess.run(
            ["docker", "run", "--rm", SCANNER, "--version"],
            capture_output=True, text=True, check=False, timeout=120,
        )
        if scanner.returncode != 0 or not scanner.stdout.strip():
            raise ValueError("pinned Trivy scanner did not report its version")
        report_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="operatoros-docker-rescan.", dir=report_path.parent) as temporary:
            scan_root = Path(temporary)
            cache = scan_root / "cache"
            evidence_dir = report_path.parent / f"{report_path.stem}-reports"
            database = refresh_vulnerability_database(cache, report_path.parent)
            report["scanner"] = {"image": SCANNER, "version": scanner.stdout.strip()}
            report["vulnerability_database"] = database

            def scan_image(role: str, image_archive: bytes, expected_digest: str) -> tuple[bytes, bytes]:
                input_path = scan_root / f"{role}.docker.tar"
                input_path.write_bytes(image_archive)
                reports = scan_root / role
                scan_bytes, sbom_bytes = run_trivy(role, input_path, reports, cache, report_path.parent)
                scan_evidence_path = write_private_report(evidence_dir, f"{role}.scan.json", scan_bytes)
                sbom_evidence_path = write_private_report(evidence_dir, f"{role}.sbom.cdx.json", sbom_bytes)
                report.setdefault("images", {})[role] = {
                    "config_digest": expected_digest,
                    "scan_sha256": sha256(scan_bytes),
                    "sbom_sha256": sha256(sbom_bytes),
                    "scan_report_path": scan_evidence_path.relative_to(report_path.parent).as_posix(),
                    "sbom_report_path": sbom_evidence_path.relative_to(report_path.parent).as_posix(),
                }
                try:
                    release_bundle.security_reports(reports, {"image_id": expected_digest})
                except ValueError as error:
                    diagnostics = ensure_private_diagnostics(report_path.parent)
                    (diagnostics / f"{role}-scan.json").write_bytes(scan_bytes)
                    (diagnostics / f"{role}-sbom.cdx.json").write_bytes(sbom_bytes)
                    (diagnostics / f"{role}-policy-failure.txt").write_text(
                        str(error)[:16_384] + "\n", encoding="utf-8"
                    )
                    raise
                return scan_bytes, sbom_bytes

            rescanned_files, rescanned_manifest = collect_security_evidence(
                files, manifest, source_sha, scanner.stdout, database, scan_image
            )
            validate_security_reports(rescanned_files, rescanned_manifest)
            report.update({
                "status": "PASS",
                "scanner": rescanned_manifest["security_evidence"]["scanner"],
                "vulnerability_database": database,
                "images": {
                    role: {
                        **image,
                        "scan_report_path": f"{report_path.stem}-reports/{role}.scan.json",
                        "sbom_report_path": f"{report_path.stem}-reports/{role}.sbom.cdx.json",
                    }
                    for role, image in rescanned_manifest["security_evidence"]["images"].items()
                },
            })
    except (OSError, tarfile.TarError, json.JSONDecodeError, subprocess.TimeoutExpired, ValueError) as error:
        report["failure"] = str(error)[:500]
    report_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary_report = report_path.with_suffix(report_path.suffix + ".candidate")
    temporary_report.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    temporary_report.replace(report_path)
    return report


def extract_candidate(archive_path: Path, source_sha: str, destination: Path) -> dict[str, Any]:
    files, manifest, archive_sha256 = verify_archive(archive_path, source_sha)
    if destination.exists() or destination.is_symlink():
        raise ValueError("candidate extraction destination already exists")
    destination.mkdir(mode=0o700, parents=False)
    for name, data in files.items():
        relative = safe_relative(name)
        output = destination.joinpath(*relative.parts)
        directory_mode = 0o700
        output.parent.mkdir(mode=directory_mode, parents=True, exist_ok=True)
        parent = output.parent
        while parent != destination:
            parent.chmod(directory_mode)
            parent = parent.parent
        output.write_bytes(data)
        output.chmod(0o600 if name.endswith(".env.example") else 0o644)
    return {"source_commit": source_sha, "archive_sha256": archive_sha256, "manifest": manifest}


def add_persistence_marker(data_dir: Path, source_sha: str) -> str:
    database = data_dir / "operatoros.sqlite"
    if database.is_symlink() or not database.is_file():
        raise ValueError("synthetic database file is missing or not regular")
    marker = str(uuid.uuid4())
    metadata = json.dumps({"source_commit": source_sha, "purpose": "synthetic Docker consumer"}, sort_keys=True)
    try:
        connection = sqlite3.connect(f"file:{database}?mode=rw", uri=True, timeout=10)
        try:
            connection.execute(
                "INSERT INTO operations_audit_events "
                "(event_id, actor_id, actor_role, capability, entity_type, entity_reference, "
                "operation, risk_level, source, success, metadata, schema_version) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    marker,
                    "synthetic-docker-consumer",
                    "SYSTEM",
                    "release_consumer",
                    "DOCKER_RELEASE",
                    source_sha,
                    "ARCHIVE_CONSUMER_PERSISTENCE",
                    "LOW",
                    "CI",
                    1,
                    metadata,
                    "1",
                ),
            )
            connection.commit()
        finally:
            connection.close()
        return marker
    except sqlite3.Error as error:
        raise ValueError("synthetic persistence marker could not be written") from error


def add_synthetic_attachment(data_dir: Path, source_sha: str) -> dict[str, Any]:
    staff_id = f"docker-consumer-{source_sha[:12]}"
    context_id = f"docker-consumer-{source_sha[:12]}"
    content = f"%PDF-1.4\n% synthetic Docker consumer attachment {source_sha}\n%%EOF\n".encode()
    digest = sha256(content)
    attachment = data_dir / "upp-reports" / "sha256" / digest[:2] / digest
    attachment.parent.mkdir(mode=0o2770, parents=True, exist_ok=True)
    attachment.write_bytes(content)
    attachment.chmod(0o660)
    database = data_dir / "operatoros.sqlite"
    try:
        connection = sqlite3.connect(f"file:{database}?mode=rw", uri=True, timeout=10)
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute(
                "INSERT INTO staff_members (id, full_name, normalized_name) VALUES (?, ?, ?)",
                (staff_id, "Synthetic Docker Consumer", "synthetic docker consumer"),
            )
            connection.execute(
                "INSERT INTO staff_ptk_administration (staff_member_id, revision, context_id, preparation) "
                "VALUES (?, 1, ?, '{}')",
                (staff_id, context_id),
            )
            connection.execute(
                "INSERT INTO staff_ptk_documents "
                "(id, staff_member_id, slot, context_id, label, media_type, file_sha256, file_size_bytes, uploaded_at, version) "
                "VALUES (?, ?, 'task', ?, 'Synthetic qualification attachment', 'application/pdf', ?, ?, ?, 1)",
                (
                    f"docker-consumer-document-{source_sha[:12]}",
                    staff_id,
                    context_id,
                    digest,
                    len(content),
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
            connection.commit()
        finally:
            connection.close()
    except sqlite3.Error as error:
        raise ValueError("synthetic attachment fixture could not be recorded") from error
    return {"sha256": digest, "size_bytes": len(content)}


def has_synthetic_attachment(
    data_dir: Path, source_sha: str, expected: dict[str, Any]
) -> bool:
    digest = expected.get("sha256")
    size = expected.get("size_bytes")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        return False
    if not isinstance(size, int) or size <= 0:
        return False
    attachment = data_dir / "upp-reports" / "sha256" / digest[:2] / digest
    database = data_dir / "operatoros.sqlite"
    if attachment.is_symlink() or not attachment.is_file() or database.is_symlink() or not database.is_file():
        return False
    try:
        content = attachment.read_bytes()
        connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=10)
        try:
            row = connection.execute(
                "SELECT file_sha256,file_size_bytes FROM staff_ptk_documents WHERE id = ?",
                (f"docker-consumer-document-{source_sha[:12]}",),
            ).fetchone()
        finally:
            connection.close()
        return (
            row == (digest, size)
            and len(content) == size
            and sha256(content) == digest
        )
    except (OSError, sqlite3.Error):
        return False


def maintenance_command(
    image: str,
    env_file: Path,
    data_dir: Path,
    *args: str,
    entrypoint: str = "bun",
    extra_env: tuple[str, ...] = (),
) -> list[str]:
    return [
        "docker", "run", "--rm", "--network", "none", "--read-only",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--user", "1000:1000", "--env-file", str(env_file),
        "-e", "OPERATOROS_DATA_DIR=/var/lib/operatoros/data",
        *[item for variable in extra_env for item in ("-e", variable)],
        "-v", f"{data_dir}:/var/lib/operatoros/data:rw",
        "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m",
        "--entrypoint", entrypoint, image, *args,
    ]


def bootstrap_fresh_synthetic_database(
    image: str, env_file: Path, data_dir: Path, expected_schema: str
) -> None:
    output = qualification.run(
        maintenance_command(
            image,
            env_file,
            data_dir,
            "packages/db/src/db-cli.ts",
            "bootstrap",
            "--data-dir",
            "/var/lib/operatoros/data",
        ),
        timeout=120,
    )
    if output != f"BOOTSTRAPPED {expected_schema}":
        raise qualification.QualificationFailure("fresh_synthetic_database_bootstrap_failed")


SYNTHETIC_S60_PREPARATION_SCRIPT = r'''
import { openDatabase, S60_SCHEMA_VERSION, S61_SCHEMA_FINGERPRINT, S61_SCHEMA_VERSION, schemaFingerprint } from "/app/packages/db/src/index.ts";
import { join } from "node:path";
import { S60_SCHEMA_FINGERPRINT } from "/app/packages/db/src/manifest.ts";

const root = process.env.OPERATOROS_DATA_DIR;
if (!root) throw new Error("SYNTHETIC_DATA_ROOT_MISSING");
const database = openDatabase(join(root, "operatoros.sqlite"), { validate: false });
try {
  const currentLedger = database.client.query(
    "SELECT schema_fingerprint FROM operatoros_schema_migrations WHERE version = ?",
  ).get(S61_SCHEMA_VERSION);
  if (!currentLedger || currentLedger.schema_fingerprint !== S61_SCHEMA_FINGERPRINT ||
      schemaFingerprint(database.client) !== S61_SCHEMA_FINGERPRINT) {
    throw new Error("SYNTHETIC_CURRENT_SCHEMA_MISMATCH");
  }
  database.client.exec("DROP TABLE inventory_label_settings");
  database.client.run("DELETE FROM operatoros_schema_migrations WHERE version = ?", [S61_SCHEMA_VERSION]);
  const ledger = database.client.query(
    "SELECT schema_fingerprint FROM operatoros_schema_migrations WHERE version = ?",
  ).get(S60_SCHEMA_VERSION);
  if (!ledger || ledger.schema_fingerprint !== S60_SCHEMA_FINGERPRINT ||
      schemaFingerprint(database.client) !== S60_SCHEMA_FINGERPRINT) {
    throw new Error("SYNTHETIC_S60_FINGERPRINT_MISMATCH");
  }
  console.log(`SYNTHETIC_S60_PREPARED ${S60_SCHEMA_VERSION}`);
} finally {
  database.close();
}
'''


def prepare_synthetic_s60_database(image: str, env_file: Path, data_dir: Path) -> str:
    output = qualification.run(
        maintenance_command(
            image,
            env_file,
            data_dir,
            "-e",
            SYNTHETIC_S60_PREPARATION_SCRIPT,
        ),
        timeout=120,
    )
    prefix = "SYNTHETIC_S60_PREPARED "
    if not output.startswith(prefix):
        raise qualification.QualificationFailure("synthetic_s60_preparation_failed")
    previous_schema = output.removeprefix(prefix)
    if not re.fullmatch(r"[0-9]{8}_s[0-9]+", previous_schema):
        raise qualification.QualificationFailure("synthetic_s60_preparation_failed")
    return previous_schema


def prepare_supported_synthetic_upgrade(
    image: str, env_file: Path, data_dir: Path, expected_schema: str
) -> tuple[str, dict[str, Any]]:
    previous_schema = prepare_synthetic_s60_database(image, env_file, data_dir)
    database_before_upgrade = qualification.synthetic_database_status(
        data_dir,
        previous_schema,
        as_root=True,
        cli_expected_schema=expected_schema,
    )
    return previous_schema, database_before_upgrade


def migrate_synthetic_database(
    image: str, env_file: Path, data_dir: Path, expected_schema: str
) -> None:
    output = qualification.run(
        maintenance_command(
            image,
            env_file,
            data_dir,
            "packages/db/src/db-cli.ts",
            "migrate-operational",
            "--data-dir",
            "/var/lib/operatoros/data",
            "--authorize-target",
            expected_schema,
            extra_env=("OPERATOROS_OPERATIONAL_MIGRATION_WRAPPER=docker-deploy-v1",),
        ),
        timeout=120,
    )
    if output != f"MIGRATED {expected_schema}":
        raise qualification.QualificationFailure("supported_synthetic_schema_upgrade_failed")


def verify_private_mode(path: Path, mode: int) -> None:
    # The hosted runner cannot traverse the UID 1000 synthetic data directory.
    # GNU stat inspects metadata only and does not follow a final symlink.
    metadata = qualification.run(
        ["sudo", "-n", "--", "stat", "--format=%f %g", "--", str(path)], timeout=15
    )
    raw_mode, raw_gid = metadata.split()
    file_mode = int(raw_mode, 16)
    if not stat.S_ISREG(file_mode) or stat.S_IMODE(file_mode) != mode:
        raise ValueError(f"synthetic maintenance file {path.name} has an unexpected type or permission mode")
    if mode & 0o060 and int(raw_gid) != 1000:
        raise ValueError(f"synthetic shared file {path.name} has an unexpected group")


def verify_shared_directory(path: Path) -> None:
    metadata = qualification.run(
        ["sudo", "-n", "--", "stat", "--format=%f %g", "--", str(path)], timeout=15
    )
    raw_mode, raw_gid = metadata.split()
    directory_mode = int(raw_mode, 16)
    if not stat.S_ISDIR(directory_mode) or stat.S_IMODE(directory_mode) != 0o2770 or int(raw_gid) != 1000:
        raise ValueError(f"synthetic shared directory {path.name} has an unexpected type, group, or permission mode")


def verify_compose_runtime(
    configuration: dict[str, Any], data_dir: Path, deploy_dir: Path, caddyfile_path: Path
) -> None:
    services = configuration.get("services") if isinstance(configuration, dict) else None
    if not isinstance(services, dict):
        raise ValueError("effective Compose services are missing")
    for name in ("operatoros-api", "operatoros-caddy"):
        service = services.get(name)
        if not isinstance(service, dict) or service.get("user") != "1001:1000":
            raise ValueError(f"effective Compose runtime identity is invalid for {name}")

    expected = {
        "operatoros-api": {"/var/lib/operatoros/data": data_dir},
        "operatoros-caddy": {
            "/data": deploy_dir / "caddy-data",
            "/config": deploy_dir / "caddy-config",
        },
    }
    for name, targets in expected.items():
        service = services[name]
        volumes = service.get("volumes")
        if not isinstance(volumes, list):
            raise ValueError(f"effective Compose mounts are missing for {name}")
        binds = {
            str(item.get("target")): item
            for item in volumes
            if isinstance(item, dict) and item.get("type") == "bind"
        }
        wanted_targets = set(targets) | ({"/etc/caddy/Caddyfile"} if name == "operatoros-caddy" else set())
        if len(binds) != len(volumes) or set(binds) != wanted_targets:
            raise ValueError(f"effective Compose mounts are unexpected for {name}")
        for target, source in targets.items():
            item = binds.get(target)
            if (
                not item
                or Path(str(item.get("source", ""))).resolve() != source.resolve()
                or item.get("read_only", False) is True
            ):
                raise ValueError(f"effective Compose data mount is invalid for {name}")
        if name == "operatoros-caddy":
            caddyfile = binds.get("/etc/caddy/Caddyfile")
            if (
                not caddyfile
                or caddyfile.get("read_only") is not True
                or Path(str(caddyfile.get("source", ""))).resolve() != caddyfile_path.resolve()
            ):
                raise ValueError("effective Caddyfile mount must match the read-only candidate file")


def has_persistence_marker(data_dir: Path, marker: str, source_sha: str, *, as_root: bool = False) -> bool:
    database = data_dir / "operatoros.sqlite"
    if not as_root and (database.is_symlink() or not database.is_file()):
        return False
    try:
        if as_root:
            query = (
                "import pathlib,sqlite3,sys; "
                "db,marker,source=sys.argv[1:]; "
                "p=pathlib.Path(db); "
                "sys.exit(1) if p.is_symlink() or not p.is_file() else None; "
                "c=sqlite3.connect('file:'+db+'?mode=ro',uri=True,timeout=10); "
                "r=c.execute(\"SELECT 1 FROM operations_audit_events WHERE event_id=? "
                "AND entity_reference=? AND operation='ARCHIVE_CONSUMER_PERSISTENCE' LIMIT 1\", "
                "(marker,source)).fetchone(); print('1' if r==(1,) else '0')"
            )
            checked = subprocess.run(
                ["sudo", "-n", "--", sys.executable or "python3", "-c", query, str(database), marker, source_sha],
                capture_output=True,
                text=True,
                check=False,
                timeout=15,
            )
            return checked.returncode == 0 and checked.stdout.strip() == "1"
        connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=10)
        try:
            result = connection.execute(
                "SELECT 1 FROM operations_audit_events "
                "WHERE event_id = ? AND entity_reference = ? "
                "AND operation = 'ARCHIVE_CONSUMER_PERSISTENCE' LIMIT 1",
                (marker, source_sha),
            ).fetchone()
        finally:
            connection.close()
        return result == (1,)
    except sqlite3.Error:
        return False


def consume_archive(archive_path: Path, source_sha: str, report_path: Path) -> dict[str, Any]:
    event_name = os.environ.get("GITHUB_EVENT_NAME", "")
    github_ref = os.environ.get("GITHUB_REF", "")
    allowed_event_refs = {
        "pull_request": re.fullmatch(r"refs/pull/[1-9][0-9]*/merge", github_ref) is not None,
        "merge_group": github_ref.startswith("refs/heads/gh-readonly-queue/"),
        "push": github_ref == "refs/heads/main",
        "workflow_dispatch": github_ref.startswith(("refs/heads/", "refs/tags/")),
        "workflow_call": github_ref.startswith(("refs/heads/", "refs/tags/")),
    }
    if (
        os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or not allowed_event_refs.get(event_name, False)
        or os.environ.get("GITHUB_SHA") != source_sha
    ):
        raise ValueError("Docker candidate consumer requires a matching GitHub-hosted candidate event")
    runner_temp_raw = os.environ.get("RUNNER_TEMP")
    if not runner_temp_raw:
        raise ValueError("GitHub runner temporary root is missing")
    runner_temp = Path(runner_temp_raw)
    if runner_temp.resolve(strict=True) != runner_temp:
        raise ValueError("GitHub runner temporary root is not canonical")

    started = qualification.time.monotonic()
    report: dict[str, Any] = {
        "source_commit": source_sha,
        "status": "FAIL",
        "stages": {},
        "cleanup_verified": False,
    }
    workspace: Path | None = None
    env_file: Path | None = None
    project = ""
    owned_images: list[str] = []
    stage = "candidate_archive_verification"
    cleanup = {
        "compose_down": True,
        "project_resources_absent": True,
        "owned_images_absent": True,
        "workspace_removed": True,
    }
    try:
        _files, manifest, archive_sha256 = verify_archive(archive_path, source_sha)
        report["archive_sha256"] = archive_sha256
        api_image = manifest["api_image"]["reference"]
        caddy_image = manifest["caddy_image"]["reference"]
        image_references = [api_image, caddy_image]
        run_id = os.environ.get("GITHUB_RUN_ID", "")
        if not re.fullmatch(r"[1-9][0-9]*", run_id):
            raise ValueError("GitHub run identity is invalid")
        project = f"opos-consumer-{source_sha[:12]}-{run_id[-12:]}"
        if not qualification.project_resources(project, ("operatoros-api", "operatoros-caddy")):
            raise ValueError("consumer runner has a conflicting Compose project or container")
        qualification.assert_image_references_available(image_references)
        owned_images = image_references
        workspace = Path(tempfile.mkdtemp(prefix="operatoros-docker-rehearsal-consumer-", dir=runner_temp))
        workspace.chmod(0o700)
        bundle = workspace / "bundle"
        stage = "candidate_archive_extraction"
        extracted = extract_candidate(archive_path, source_sha, bundle)
        if extracted["archive_sha256"] != archive_sha256:
            raise ValueError("consumer extracted a different candidate archive")

        stage = "candidate_image_import"
        qualification.run(["docker", "load", "--input", str(bundle / "docker-images.tar")], timeout=300)
        imported_archive = workspace / "imported-docker-images.tar"
        qualification.run(
            ["docker", "save", "--output", str(imported_archive), api_image, caddy_image],
            timeout=300,
        )
        imported_config_digests = verify_docker_image_identities(
            imported_archive.read_bytes(), manifest["api_image"], manifest["caddy_image"]
        )
        api_id = qualification.run(["docker", "image", "inspect", "--format", "{{.Id}}", api_image])
        caddy_id = qualification.run(["docker", "image", "inspect", "--format", "{{.Id}}", caddy_image])
        runtime_report = json.loads(qualification.run(
            ["python3", "scripts/check-bun-sqlite-runtime.py", "--engine", "docker", api_image], timeout=90
        ))
        runtime = manifest["runtime"]
        if not isinstance(runtime_report, dict) or (
            runtime_report.get("status") != "PASS"
            or runtime_report.get("bun") != runtime["bun"]
            or runtime_report.get("sqlite") != runtime["sqlite"]
            or runtime_report.get("bunBinarySha256") != runtime["bun_binary_sha256"]
            or runtime_report.get("sqliteSourceId") != runtime["sqlite_source_id"]
            or runtime_report.get("fts5") != runtime["fts5"]
        ):
            raise ValueError("consumer runtime does not match the candidate manifest")
        report["stages"]["archive_image_import"] = "PASS"
        stage = "application_image_contents"
        qualification.verify_application_image(api_image)
        report["stages"]["application_image_contents"] = "PASS"
        report["images"] = {
            "api_config_digest": imported_config_digests[api_image][1],
            "caddy_config_digest": imported_config_digests[caddy_image][1],
        }
        report["runtime"] = {
            "bun": runtime_report["bun"],
            "sqlite": runtime_report["sqlite"],
            "fts5": runtime_report["fts5"],
        }

        stage = "fresh_synthetic_database_setup"
        data_dir = workspace / "data"
        data_dir.mkdir(mode=0o700)
        deploy_dir = workspace / "deploy"
        deploy_dir.mkdir(mode=0o700)
        qualification.write_private_file(deploy_dir / "cloudflared.token", "synthetic-consumer-test-token\n")
        (deploy_dir / "caddy-data").mkdir(mode=0o700)
        (deploy_dir / "caddy-config").mkdir(mode=0o700)
        expected_schema = qualification.run(
            ["bun", "packages/db/src/schema-version-cli.ts", "--format", "current"]
        )
        database_path = data_dir / "operatoros.sqlite"
        if database_path.exists() or database_path.is_symlink():
            raise ValueError("fresh synthetic data root unexpectedly contains a database")
        report["database_before_deploy"] = {"database_exists": False, "expected_schema": expected_schema}
        qualification.run(["sudo", "chown", "-R", "1000:1000", "--", str(data_dir), str(deploy_dir)], timeout=30)
        qualification.prepare_synthetic_runtime_acls(data_dir, deploy_dir)
        for directory in (data_dir, deploy_dir / "caddy-data", deploy_dir / "caddy-config"):
            verify_shared_directory(directory)
        auth_secret = qualification.secrets.token_urlsafe(48)
        backup_key = qualification.base64.b64encode(qualification.secrets.token_bytes(32)).decode("ascii")
        if auth_secret == backup_key:
            raise ValueError("synthetic consumer secrets were not independently generated")
        api_env = workspace / "api.env"
        qualification.write_private_file(api_env, qualification.synthetic_api_environment(auth_secret, backup_key))
        stage = "fresh_synthetic_database_bootstrap"
        bootstrap_fresh_synthetic_database(api_image, api_env, data_dir, expected_schema)
        report["database_after_bootstrap"] = qualification.synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )
        report["stages"]["fresh_synthetic_database_bootstrap"] = "PASS"
        (data_dir / "backups").mkdir(mode=0o700)
        qualification.prepare_synthetic_runtime_acls(data_dir, deploy_dir)
        qualification.validate_synthetic_runtime_storage(data_dir, deploy_dir)
        for directory in (data_dir, data_dir / "backups", deploy_dir / "caddy-data", deploy_dir / "caddy-config"):
            verify_shared_directory(directory)
        api_port = qualification.get_free_port()
        http_port = qualification.get_free_port()
        while api_port == http_port:
            http_port = qualification.get_free_port()
        env_file = workspace / "compose.env"
        qualification.write_private_file(
            env_file,
            qualification.compose_environment(
                api_image=api_image,
                caddy_image=caddy_image,
                api_env=api_env,
                data_dir=data_dir,
                deploy_dir=deploy_dir,
                caddyfile=bundle / "deploy/docker/Caddyfile",
                api_port=api_port,
                http_port=http_port,
            ),
        )
        compose = [
            "docker", "compose", "--project-name", project, "--profile", "local",
            "--env-file", str(env_file), "--file", str(bundle / "deploy/docker/docker-compose.yml"),
        ]
        stage = "compose_configuration"
        effective_compose = json.loads(qualification.run([*compose, "config", "--format", "json"], timeout=30))
        verify_compose_runtime(
            effective_compose, data_dir, deploy_dir, bundle / "deploy/docker/Caddyfile"
        )
        report["stages"]["compose_configuration"] = "PASS"
        stage = "compose_deploy"
        qualification.run([*compose, "up", "--detach"], timeout=180)
        stage = "candidate_health_and_routes"
        qualification.wait_ready(f"http://127.0.0.1:{http_port}/ready")
        qualification.verify_routes(http_port)
        if qualification.run(["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]) != api_id:
            raise ValueError("consumer API container does not use the candidate image")
        if qualification.run(["docker", "inspect", "--format", "{{.Image}}", "operatoros-caddy"]) != caddy_id:
            raise ValueError("consumer Caddy container does not use the candidate image")
        report["stages"]["health_readiness_spa_and_security_routes"] = "PASS"
        report["database_after_first_deploy"] = qualification.synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )
        report["stages"]["fresh_synthetic_database_first_deploy"] = "PASS"

        stage = "seed_synthetic_persistence_and_attachment"
        original_api_id = qualification.run(
            ["docker", "inspect", "--format", "{{.Id}}", "operatoros-api"]
        )
        qualification.run([*compose, "stop", "--timeout", "30", "operatoros-api"], timeout=45)
        persistence_marker = add_persistence_marker(data_dir, source_sha)
        attachment = add_synthetic_attachment(data_dir, source_sha)
        report["attachment"] = attachment
        stage = "api_container_recreation"
        qualification.run(
            [*compose, "up", "--detach", "--force-recreate", "--no-deps", "operatoros-api"],
            timeout=120,
        )
        recreated_api_id = qualification.run(
            ["docker", "inspect", "--format", "{{.Id}}", "operatoros-api"]
        )
        if recreated_api_id == original_api_id:
            raise ValueError("API container was not recreated")
        qualification.wait_ready(f"http://127.0.0.1:{http_port}/ready")
        qualification.verify_routes(http_port)
        report["database_after_recreation"] = qualification.synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )
        if not has_persistence_marker(data_dir, persistence_marker, source_sha, as_root=True):
            raise ValueError("synthetic persistence marker did not survive API container recreation")
        report["stages"]["persistent_synthetic_sqlite_after_container_recreation"] = "PASS"

        stage = "stop_for_supported_synthetic_upgrade"
        qualification.run([*compose, "stop", "--timeout", "30", "operatoros-api"], timeout=45)
        stage = "prepare_supported_synthetic_upgrade"
        previous_schema, report["database_before_supported_upgrade"] = (
            prepare_supported_synthetic_upgrade(api_image, api_env, data_dir, expected_schema)
        )
        stage = "apply_supported_synthetic_upgrade"
        migrate_synthetic_database(api_image, api_env, data_dir, expected_schema)
        report["database_after_supported_upgrade"] = qualification.synthetic_database_status(
            data_dir, expected_schema, as_root=True
        )
        if (
            not has_persistence_marker(data_dir, persistence_marker, source_sha, as_root=True)
            or not has_synthetic_attachment(data_dir, source_sha, attachment)
        ):
            raise ValueError("supported synthetic schema upgrade did not preserve database or attachment data")
        report["stages"]["supported_synthetic_schema_upgrade_and_data_preservation"] = "PASS"

        stage = "candidate_restart_after_supported_upgrade"
        qualification.run(
            [*compose, "up", "--detach", "--force-recreate", "--no-deps", "operatoros-api"],
            timeout=120,
        )
        upgraded_api_id = qualification.run(
            ["docker", "inspect", "--format", "{{.Id}}", "operatoros-api"]
        )
        if upgraded_api_id == recreated_api_id:
            raise ValueError("API container was not recreated after the supported schema upgrade")
        qualification.wait_ready(f"http://127.0.0.1:{http_port}/ready")
        qualification.verify_routes(http_port)
        if (
            not has_persistence_marker(data_dir, persistence_marker, source_sha, as_root=True)
            or not has_synthetic_attachment(data_dir, source_sha, attachment)
        ):
            raise ValueError("synthetic data did not survive candidate startup after the supported upgrade")
        report["stages"]["candidate_startup_after_supported_schema_upgrade"] = "PASS"

        stage = "maintenance_lock_refusal_while_running"
        refused = subprocess.run(
            maintenance_command(
                api_image, api_env, data_dir, "apps/api/src/backup-cli.ts", "backup"
            ),
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        if refused.returncode == 0 or "Another backup or restore operation is already active" not in refused.stderr:
            raise ValueError("exclusive maintenance did not fail closed while the application held flock")
        report["stages"]["exclusive_maintenance_refused_while_running"] = "PASS"

        stage = "sigterm_shutdown"
        qualification.run([*compose, "stop", "--timeout", "30", "operatoros-api"], timeout=45)
        state = qualification.run(
            ["docker", "inspect", "--format", "{{.State.Status}}:{{.State.ExitCode}}", "operatoros-api"]
        )
        if state != "exited:0" or qualification.status_code(f"http://127.0.0.1:{http_port}/health") == 200:
            raise ValueError("application did not stop cleanly on SIGTERM")
        report["stages"]["sigterm_shutdown"] = "PASS"

        stage = "encrypted_backup_restore_drill"
        backup = subprocess.run(
            maintenance_command(
                api_image, api_env, data_dir, "apps/api/src/backup-cli.ts", "backup"
            ),
            capture_output=True,
            text=True,
            check=False,
            timeout=120,
        )
        if backup.returncode != 0:
            raise ValueError("offline encrypted backup failed")
        match = re.search(r"Encrypted backup completed: .*/(backup_[^/]+\.sqlite3)", backup.stdout)
        if match is None:
            raise ValueError("offline backup did not return its encrypted artifact name")
        backup_name = match.group(1)
        backup_path = data_dir / "backups" / backup_name
        verify_private_mode(data_dir / "operatoros.sqlite", 0o660)
        verify_private_mode(data_dir / ".operatoros-backup-cli.lock", 0o660)
        verify_private_mode(data_dir / "backups" / "backup_operations_audit.jsonl", 0o660)
        verify_private_mode(backup_path, 0o660)
        verify_private_mode(Path(str(backup_path) + ".meta.json"), 0o660)
        restore_script = r'''set -eu
d=$(mktemp -d /tmp/operatoros-restore-verify-XXXXXX)
chmod 700 "$d"
trap 'rm -rf "$d"' EXIT
bun apps/api/src/backup-cli.ts restore-disposable "$1" "$d"
RESTORE_ROOT="$d" EXPECTED_ATTACHMENT_SHA256="$2" EXPECTED_ATTACHMENT_SIZE="$3" bun -e '
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.RESTORE_ROOT;
const expectedSha = process.env.EXPECTED_ATTACHMENT_SHA256;
const expectedSize = Number(process.env.EXPECTED_ATTACHMENT_SIZE);
if (!root || !expectedSha || !Number.isSafeInteger(expectedSize)) {
  throw new Error("restore evidence inputs are invalid");
}

const db = new Database(join(root, "operatoros.sqlite"), { readonly: true });
try {
  const rows = db.query("SELECT file_sha256,file_size_bytes FROM staff_ptk_documents").all();
  if (rows.length !== 1 || rows[0].file_sha256 !== expectedSha || rows[0].file_size_bytes !== expectedSize) {
    throw new Error("restored attachment metadata differs");
  }
  const path = join(root, "upp-reports", "sha256", expectedSha.slice(0, 2), expectedSha);
  const bytes = readFileSync(path);
  if (bytes.length !== expectedSize || createHash("sha256").update(bytes).digest("hex") !== expectedSha) {
    throw new Error("restored attachment bytes differ");
  }
  console.log("RESTORED_DISPOSABLE_ATTACHMENTS_VERIFIED");
} finally {
  db.close();
}'
'''
        restore = subprocess.run(
            [
                "docker", "run", "--rm", "--network", "none", "--read-only",
                "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                "--user", "1000:1000", "--env-file", str(api_env),
                "-e", "OPERATOROS_DATA_DIR=/var/lib/operatoros/data",
                "-v", f"{data_dir}:/var/lib/operatoros/data:rw",
                "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m",
                "--entrypoint", "sh", api_image,
                "-ec", restore_script,
                "--", backup_name, attachment["sha256"], str(attachment["size_bytes"]),
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=120,
        )
        if (
            restore.returncode != 0
            or "RESTORED_DISPOSABLE" not in restore.stdout
            or "RESTORED_DISPOSABLE_ATTACHMENTS_VERIFIED" not in restore.stdout
        ):
            raise ValueError("encrypted backup did not restore the database and attachment into the isolated disposable directory")
        lock_probe = subprocess.run(
            maintenance_command(
                api_image,
                api_env,
                data_dir,
                "--nonblock", "--exclusive", "--conflict-exit-code", "75",
                "/var/lib/operatoros/data/.operatoros-backup-cli.lock", "true",
                entrypoint="flock",
            ),
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        if lock_probe.returncode != 0:
            raise ValueError("flock lock was not released after offline maintenance")
        report["stages"]["encrypted_backup_restore_and_permissions"] = "PASS"
        report["stages"]["synthetic_attachment_bytes_after_backup_restore"] = "PASS"

        stage = "restart_after_maintenance"
        qualification.run([*compose, "up", "--detach", "--no-deps", "operatoros-api"], timeout=120)
        qualification.wait_ready(f"http://127.0.0.1:{http_port}/ready")
        qualification.verify_routes(http_port)
        report["stages"]["restart_after_offline_maintenance"] = "PASS"
        report["stages"]["compose_deploy"] = "PASS"
        report["status"] = "PASS"
    except Exception as error:
        report["failure_stage"] = stage
        report["failure_code"] = getattr(error, "code", "consumer_qualification_failed")
        report["failure_message"] = f"{type(error).__name__}: {error}"
        if project:
            report["compose_diagnostics"] = {
                "api": qualification.container_diagnostics("operatoros-api"),
                "caddy": qualification.container_diagnostics("operatoros-caddy"),
            }
    finally:
        if project and env_file and env_file.is_file():
            down = subprocess.run(
                [
                    "docker", "compose", "--project-name", project, "--profile", "local",
                    "--env-file", str(env_file), "--file",
                    str(workspace / "bundle/deploy/docker/docker-compose.yml"),
                    "down", "--volumes", "--remove-orphans", "--timeout", "20",
                ],
                capture_output=True, text=True, check=False, timeout=60,
            )
            cleanup["compose_down"] = down.returncode == 0
            cleanup["project_resources_absent"] = qualification.project_resources(
                project, ("operatoros-api", "operatoros-caddy")
            )
        if owned_images and cleanup["project_resources_absent"]:
            cleanup["owned_images_absent"] = qualification.remove_owned_images(owned_images)
        if workspace is not None and workspace.exists() and all(
            cleanup[name] for name in ("compose_down", "project_resources_absent", "owned_images_absent")
        ):
            cleanup["workspace_removed"] = qualification.remove_private_root(workspace)
        elif workspace is not None and workspace.exists():
            cleanup["workspace_removed"] = False
        report["cleanup"] = cleanup
        report["cleanup_verified"] = all(cleanup.values())
        if not report["cleanup_verified"]:
            report["status"] = "FAIL"
            report["failure_stage"] = report.get("failure_stage", "cleanup")
            report["failure_code"] = "consumer_cleanup_unverified"
        report["duration_seconds"] = round(qualification.time.monotonic() - started, 2)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    finalizer = sub.add_parser("finalize")
    finalizer.add_argument("archive", type=Path)
    finalizer.add_argument("source_sha")
    finalizer.add_argument("--report", type=Path)
    verifier = sub.add_parser("verify")
    verifier.add_argument("archive", type=Path)
    verifier.add_argument("source_sha")
    provenance = sub.add_parser("verify-attestation")
    provenance.add_argument("archive", type=Path)
    provenance.add_argument("source_sha")
    extractor = sub.add_parser("extract")
    extractor.add_argument("archive", type=Path)
    extractor.add_argument("source_sha")
    extractor.add_argument("destination", type=Path)
    image_digests = sub.add_parser("image-digests")
    image_digests.add_argument("archive", type=Path)
    image_digests.add_argument("references", nargs="+")
    consumer = sub.add_parser("consume")
    consumer.add_argument("archive", type=Path)
    consumer.add_argument("source_sha")
    consumer.add_argument("--report", type=Path, required=True)
    rescan = sub.add_parser("rescan")
    rescan.add_argument("archive", type=Path)
    rescan.add_argument("source_sha")
    rescan.add_argument("--report", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "finalize":
            result = finalize(args.archive, args.source_sha, args.report)
        elif args.command == "verify":
            _files, manifest, digest = verify_archive(args.archive, args.source_sha)
            result = {"source_commit": args.source_sha, "archive_sha256": digest, "manifest": manifest}
        elif args.command == "verify-attestation":
            result = verify_attestation(args.archive, args.source_sha)
        elif args.command == "extract":
            result = extract_candidate(args.archive, args.source_sha, args.destination)
        elif args.command == "rescan":
            result = rescan_archive(args.archive, args.source_sha, args.report)
        elif args.command == "image-digests":
            entries = docker_image_entries(args.archive.read_bytes(), set(args.references))
            result = {
                "config_digests": {
                    reference: digest for reference, (_entry, digest) in entries.items()
                }
            }
        else:
            result = consume_archive(args.archive, args.source_sha, args.report)
    except (OSError, tarfile.TarError, json.JSONDecodeError, subprocess.TimeoutExpired, ValueError) as error:
        print(json.dumps({"status": "FAIL", "reason": str(error)[:200]}))
        return 1
    status = result.get("status", "PASS")
    print(json.dumps({"status": status, **result}, sort_keys=True))
    return 0 if status == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
