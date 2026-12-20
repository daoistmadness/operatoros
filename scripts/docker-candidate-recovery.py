#!/usr/bin/env python3
"""Exercise forward recovery from a verified Docker candidate archive."""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
COMMIT = re.compile(r"[0-9a-f]{40}")


def load_module(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError("required candidate helper could not be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


qualification = load_module("docker_candidate_qualification", ROOT / "scripts/docker-candidate-qualification.py")
release = load_module("docker_candidate_release", ROOT / "scripts/docker-candidate-release.py")


def docker_snapshot() -> dict[str, list[str]]:
    commands = {
        "containers": ["docker", "container", "ls", "--all", "--no-trunc", "--format", "{{.ID}} {{.Names}}"],
        "networks": ["docker", "network", "ls", "--no-trunc", "--format", "{{.ID}} {{.Name}}"],
        "volumes": ["docker", "volume", "ls", "--format", "{{.Name}}"],
        "images": ["docker", "image", "ls", "--all", "--no-trunc", "--format", "{{.Repository}}:{{.Tag}} {{.ID}}"],
    }
    snapshot: dict[str, list[str]] = {}
    for name, command in commands.items():
        snapshot[name] = sorted(line for line in qualification.run(command).splitlines() if line.strip())
    return snapshot


def image_id(image: str) -> str | None:
    result = subprocess.run(
        ["docker", "image", "inspect", "--format", "{{.Id}}", image],
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    return result.stdout.strip() if result.returncode == 0 else None


def seed_inventory_history(database: Path) -> dict[str, Any]:
    connection = sqlite3.connect(database)
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute(
            "INSERT INTO school_units (id,name,status) VALUES (991001,'SD Recovery Fixture','ACTIVE')"
        )
        connection.execute(
            "INSERT INTO inventory_assets (id,asset_code,school_unit_id,category,item_name,funding_source,budget_year) "
            "VALUES ('ast_gate_recovery_0042','SD-IT-0042',991001,'IT','Pre-existing recovery fixture','BOS',2026)"
        )
        connection.execute(
            "INSERT INTO inventory_prefix_sequences (prefix,category,last_sequence) VALUES ('SD','IT',42)"
        )
        connection.execute(
            "INSERT INTO operations_audit_events "
            "(event_id,actor_id,actor_role,capability,entity_type,entity_reference,operation,risk_level,source,success,metadata,schema_version) "
            "VALUES ('audit-gatea-recovery-before','synthetic-admin','ADMIN','manage_inventory','INVENTORY_ASSET',"
            "'ast_gate_recovery_0042','CREATE_ASSET','LOW','SYNTHETIC_CI',1,'{\"asset_code\":\"SD-IT-0042\"}','1')"
        )
        connection.execute(
            "INSERT INTO inventory_assets (id,asset_code,school_unit_id,category,item_name,funding_source,budget_year) "
            "VALUES ('ast_gate_recovery_0043','SD-IT-0043',991001,'IT','Post-migration recovery transaction','BOS',2026)"
        )
        connection.execute(
            "UPDATE inventory_prefix_sequences SET last_sequence=43 WHERE prefix='SD' AND category='IT'"
        )
        connection.execute(
            "INSERT INTO operations_audit_events "
            "(event_id,actor_id,actor_role,capability,entity_type,entity_reference,operation,risk_level,source,success,metadata,schema_version) "
            "VALUES ('audit-gatea-recovery-after','synthetic-admin','ADMIN','manage_inventory','INVENTORY_ASSET',"
            "'ast_gate_recovery_0043','CREATE_ASSET','LOW','SYNTHETIC_CI',1,'{\"asset_code\":\"SD-IT-0043\"}','1')"
        )
        connection.commit()
    finally:
        connection.close()
    return inventory_history(database)


def inventory_history(database: Path) -> dict[str, Any]:
    query = """
import json, sqlite3, sys
path = sys.argv[1]
with sqlite3.connect('file:' + path + '?mode=ro', uri=True, timeout=10) as db:
    result = {
        'assets': db.execute("SELECT id,asset_code,school_unit_id FROM inventory_assets WHERE id LIKE 'ast_gate_recovery_%' ORDER BY id").fetchall(),
        'sequence': db.execute("SELECT prefix,category,last_sequence FROM inventory_prefix_sequences WHERE prefix='SD' AND category='IT'").fetchall(),
        'audits': db.execute("SELECT event_id,entity_reference,operation,metadata FROM operations_audit_events WHERE event_id LIKE 'audit-gatea-recovery-%' ORDER BY event_id").fetchall(),
    }
print(json.dumps(result, sort_keys=True))
"""
    completed = subprocess.run(
        ["sudo", "-n", "--", sys.executable, "-c", query, str(database)],
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    if completed.returncode != 0:
        raise RuntimeError("synthetic inventory history query failed")
    return json.loads(completed.stdout)


def recovery_command_error(stderr: str) -> str | None:
    """Keep a bounded canonical deployment error in the sanitized rehearsal report."""
    errors = [" ".join(line.split()) for line in stderr.splitlines() if line.strip().startswith("Error:")]
    return errors[-1][:500] if errors else None


def install_synthetic_recovery_provenance(archive: Path, source: str, workspace: Path) -> dict[str, str]:
    """Allow the untrusted PR recovery rehearsal to exercise deploy mechanics without production provenance."""
    bundle = archive.with_name(archive.name + ".attestation.jsonl")
    trusted_root = archive.with_name(archive.name + ".trusted-root.jsonl")
    qualification.write_private_file(
        bundle,
        json.dumps({"qualification_only": True, "source_sha": source, "archive_sha256": release.sha256(archive.read_bytes())}) + "\n",
    )
    qualification.write_private_file(trusted_root, '{"qualification_only":true}\n')

    mock_bin = workspace / "qualification-bin"
    mock_bin.mkdir(mode=0o700)
    mock_gh = mock_bin / "gh"
    qualification.write_private_file(
        mock_gh,
        "#!/usr/bin/env python3\n"
        "import json, os, sys\n"
        "expected = json.loads(os.environ['OPERATOROS_QUALIFICATION_GH_ARGS'])\n"
        "if sys.argv[1:] != expected:\n"
        "    sys.stderr.write('qualification-only provenance verifier rejected a non-exact command\\n')\n"
        "    raise SystemExit(1)\n"
        "print('synthetic qualification provenance accepted for isolated recovery rehearsal')\n",
    )
    mock_gh.chmod(0o700)

    expected_args = [
        "attestation", "verify", str(archive),
        "--repo", release.PROVENANCE_REPOSITORY,
        "--signer-repo", release.PROVENANCE_REPOSITORY,
        "--signer-workflow", release.PROVENANCE_WORKFLOW,
        "--signer-digest", source,
        "--source-ref", "refs/heads/main",
        "--source-digest", source,
        "--cert-oidc-issuer", "https://token.actions.githubusercontent.com",
        "--deny-self-hosted-runners",
        "--bundle", str(bundle),
        "--custom-trusted-root", str(trusted_root),
    ]
    return {
        "PATH": str(mock_bin) + os.pathsep + os.environ.get("PATH", ""),
        "OPERATOROS_QUALIFICATION_GH_ARGS": json.dumps(expected_args),
    }


def write_release_fixture(
    deploy_dir: Path,
    source: str,
    schema: str,
    archive_manifest: dict[str, Any],
    compose: Path,
    caddyfile: Path,
) -> Path:
    failed_release = deploy_dir / "releases" / f"failed-{source}"
    docker_dir = failed_release / "deploy" / "docker"
    docker_dir.mkdir(parents=True, mode=0o700)
    shutil.copyfile(compose, docker_dir / "docker-compose.yml")
    shutil.copyfile(caddyfile, docker_dir / "Caddyfile")
    (failed_release / ".schema_version").write_text(schema + "\n", encoding="utf-8")
    (failed_release / "manifest.json").write_text(json.dumps(archive_manifest, sort_keys=True) + "\n", encoding="utf-8")
    current = deploy_dir / "current"
    current.symlink_to(failed_release)
    return failed_release


def qualify(archive: Path, source: str, report: dict[str, Any], workspace: Path) -> None:
    if (
        os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or not COMMIT.fullmatch(source)
        or qualification.run(["git", "rev-parse", "HEAD"]) != source
    ):
        raise RuntimeError("recovery rehearsal requires the exact selected source on a GitHub-hosted runner")
    raw_temp = os.environ.get("RUNNER_TEMP")
    if not raw_temp:
        raise RuntimeError("runner temporary directory is unavailable")
    runner_temp = Path(raw_temp).resolve(strict=True)
    if archive.is_symlink():
        raise RuntimeError("candidate archive must not be a symlink")
    archive = archive.resolve(strict=True)
    if archive.parent.parent != runner_temp:
        raise RuntimeError("candidate archive is outside the runner-owned candidate root")
    files, manifest, archive_sha = release.verify_archive(archive, source)
    api_image = manifest["api_image"]["reference"]
    caddy_image = manifest["caddy_image"]["reference"]
    if not qualification.project_resources("operatoros", ("operatoros-api", "operatoros-caddy", "operatoros-cloudflared")):
        raise RuntimeError("canonical Compose project or container names already exist on the candidate runner")
    if image_id(api_image) is not None or image_id(caddy_image) is not None:
        raise RuntimeError("candidate image reference already exists before recovery rehearsal")

    report.update({
        "status": "FAIL",
        "source_commit": source,
        "archive_sha256": archive_sha,
        "stages": {},
        "cleanup_verified": False,
    })
    docker_context = workspace / "docker-config"
    docker_context.mkdir(mode=0o700)
    qualification.write_private_file(docker_context / "config.json", "{}\n")
    os.environ["DOCKER_CONFIG"] = str(docker_context)
    os.environ["DOCKER_CONTEXT"] = "default"
    recovery_env = os.environ.copy()
    recovery_env["DOCKER_CONFIG"] = str(docker_context)
    recovery_env["DOCKER_CONTEXT"] = "default"
    docker_host = qualification.run(["docker", "context", "inspect", "default", "--format", "{{.Endpoints.docker.Host}}"])
    if docker_host != "unix:///var/run/docker.sock":
        raise RuntimeError("recovery rehearsal requires the runner-local Docker engine")
    before_resources = docker_snapshot()
    data_dir = workspace / "data"
    data_dir.mkdir(mode=0o700)
    (data_dir / "backups").mkdir(mode=0o700)
    (workspace / "tmp").mkdir(mode=0o700)
    deploy_dir = workspace / "deploy"
    deploy_dir.mkdir(mode=0o700)
    (deploy_dir / "caddy-data").mkdir(mode=0o700)
    (deploy_dir / "caddy-config").mkdir(mode=0o700)
    qualification.write_private_file(deploy_dir / "cloudflared.token", "synthetic-recovery-token\n")
    qualification.run([
        "sudo", "-n", "chown", "-R", "1000:1000", "--",
        str(deploy_dir / "caddy-data"), str(deploy_dir / "caddy-config"),
    ], timeout=30)
    schema = qualification.make_synthetic_database(data_dir)
    expected_schema = manifest.get("database_schema_version") or qualification.run(
        ["bun", "packages/db/src/schema-version-cli.ts", "--format", "current"]
    )
    if schema != expected_schema:
        raise RuntimeError("synthetic database schema does not match the candidate image schema")
    expected_history = seed_inventory_history(data_dir / "operatoros.sqlite")
    report["schema"] = schema
    report["inventory_before"] = expected_history
    report["stages"]["synthetic_s58_database_with_pre_and_post_migration_records"] = "PASS"

    auth_secret = qualification.secrets.token_urlsafe(48)
    backup_key = qualification.base64.b64encode(qualification.secrets.token_bytes(32)).decode("ascii")
    api_env = workspace / "api.env"
    qualification.write_private_file(api_env, qualification.synthetic_api_environment(auth_secret, backup_key))
    api_port = qualification.get_free_port()
    http_port = qualification.get_free_port()
    while api_port == http_port:
        http_port = qualification.get_free_port()
    recovery_env.update({
        "OPERATOROS_API_ENV_FILE": str(api_env),
        "OPERATOROS_DATA_DIR": str(data_dir),
        "OPERATOROS_DEPLOY_DIR": str(deploy_dir),
        "OPERATOROS_API_IMAGE": api_image,
        "OPERATOROS_CADDY_IMAGE": caddy_image,
        "OPERATOROS_API_PORT": str(api_port),
        "OPERATOROS_HTTP_PORT": str(http_port),
        "OPERATOROS_ALLOWED_ORIGIN": f"http://127.0.0.1:{http_port}",
        "TMPDIR": str(workspace / "tmp"),
        "OPERATOROS_HEALTHCHECK_ATTEMPTS": "60",
        "OPERATOROS_HEALTHCHECK_INTERVAL": "2",
        "OPERATOROS_COMPOSE_FALLBACK_FILE": str(workspace / "missing-compose.yml"),
        "COMPOSE_PROFILES": "local",
    })
    recovery_env.update(install_synthetic_recovery_provenance(archive, source, workspace))
    report["qualification_provenance_mode"] = "synthetic exact-identity shim; not release evidence"
    report["_cleanup"] = {
        "workspace": str(workspace),
        "api_image": api_image,
        "caddy_image": caddy_image,
        "before_resources": before_resources,
        "recovery_env": recovery_env,
    }
    candidate_release = workspace / "candidate"
    extracted = release.extract_candidate(archive, source, candidate_release)
    if extracted["archive_sha256"] != archive_sha:
        raise RuntimeError("candidate extraction changed archive identity")
    active_compose = write_release_fixture(
        deploy_dir,
        source,
        schema,
        manifest,
        candidate_release / "deploy/docker/docker-compose.yml",
        candidate_release / "deploy/docker/Caddyfile",
    )
    (deploy_dir / ".maintenance_lock").write_text(
        f"pid={os.getpid()}\nsha={source}\ntarget_schema={schema}\nstarted_at={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}\n",
        encoding="utf-8",
    )
    os.chmod(deploy_dir / ".maintenance_lock", 0o600)

    qualification.run(["sudo", "-n", "chown", "-R", "1000:1000", "--", str(data_dir)], timeout=30)
    qualification.prepare_synthetic_runtime_acls(data_dir, deploy_dir)
    qualification.validate_synthetic_runtime_storage(data_dir, deploy_dir)
    report["database_validation_before_recovery"] = qualification.synthetic_database_status(
        data_dir, expected_schema, as_root=True
    )
    report["stages"]["synthetic_database_integrity_and_fingerprint"] = "PASS"
    history_before_recovery = inventory_history(data_dir / "operatoros.sqlite")
    if history_before_recovery != expected_history:
        raise RuntimeError("inventory history changed before recovery")

    recovery_command = ["bash", str(ROOT / "scripts/docker-deploy.sh"), "recover", str(archive), source, str(deploy_dir)]
    completed = subprocess.run(
        recovery_command,
        cwd=ROOT,
        env=recovery_env,
        capture_output=True,
        text=True,
        check=False,
        timeout=600,
    )
    report["recovery_command_exit_code"] = completed.returncode
    if completed.returncode != 0:
        report["failure"] = "canonical forward recovery command failed"
        detail = recovery_command_error(completed.stderr)
        if detail is not None:
            report["recovery_command_error"] = detail
        report["recovery_exit_code"] = completed.returncode
        return
    report["stages"]["synthetic_provenance_boundary"] = "PASS (qualification-only shim)"
    report["stages"]["canonical_forward_recovery"] = "PASS"

    qualification.wait_ready(f"http://127.0.0.1:{api_port}/ready")
    qualification.wait_ready(f"http://127.0.0.1:{http_port}/ready")
    if qualification.run(["docker", "inspect", "--format", "{{.Image}}", "operatoros-api"]) != qualification.run(
        ["docker", "image", "inspect", "--format", "{{.Id}}", api_image]
    ):
        raise RuntimeError("recovered API is not running the candidate image")
    report["stages"]["api_and_caddy_health_readiness"] = "PASS"

    database_after = qualification.synthetic_database_status(data_dir, expected_schema, as_root=True)
    history_after = inventory_history(data_dir / "operatoros.sqlite")
    if history_after != expected_history:
        raise RuntimeError("forward recovery did not preserve synthetic assets, codes, sequence high-water, or audit rows")
    if (deploy_dir / ".maintenance_lock").exists():
        raise RuntimeError("maintenance lock remained after successful recovery readiness")
    report["database_validation_after_recovery"] = database_after
    report["inventory_after"] = history_after
    report["stages"]["post_migration_transaction_preservation"] = "PASS"
    report["stages"]["maintenance_lock_cleared_after_readiness"] = "PASS"

    report["status"] = "PASS"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("source_sha")
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args(argv)
    result: dict[str, Any] = {"status": "FAIL", "cleanup_verified": False}
    workspace: Path | None = None
    try:
        raw_runner_temp = os.environ.get("RUNNER_TEMP")
        if not raw_runner_temp:
            raise RuntimeError("runner temporary directory is unavailable")
        runner_temp = Path(raw_runner_temp).resolve(strict=True)
        if args.archive.is_symlink() or args.report.is_symlink() or args.report.exists():
            raise RuntimeError("candidate archive or recovery report path is unsafe")
        if args.report.parent.resolve(strict=True) != args.archive.parent.resolve(strict=True):
            raise RuntimeError("recovery report must be written beside the candidate archive")
        workspace = Path(tempfile.mkdtemp(prefix="operatoros-docker-rehearsal-recovery-", dir=runner_temp))
        workspace.chmod(0o700)
        qualify(args.archive, args.source_sha, result, workspace)
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        result["failure"] = str(error)[:1000]
        result["status"] = "FAIL"
    finally:
        cleanup = True
        details = result.pop("_cleanup", {})
        if workspace is not None and workspace.exists():
            deploy_dir = workspace / "deploy"
            current_compose = deploy_dir / "current" / "deploy" / "docker" / "docker-compose.yml"
            recovery_env = details.get("recovery_env")
            if current_compose.is_file() and isinstance(recovery_env, dict):
                recovery_env["OPERATOROS_CADDYFILE"] = str(current_compose.with_name("Caddyfile"))
                try:
                    if not qualification.project_resources(
                        "operatoros", ("operatoros-api", "operatoros-caddy", "operatoros-cloudflared")
                    ):
                        down = subprocess.run(
                            ["docker", "compose", "-p", "operatoros", "--profile", "local", "-f", str(current_compose), "down", "--remove-orphans"],
                            cwd=ROOT,
                            env=recovery_env,
                            capture_output=True,
                            text=True,
                            check=False,
                            timeout=90,
                        )
                        cleanup = cleanup and down.returncode == 0
                except (OSError, subprocess.TimeoutExpired):
                    cleanup = False

            for image in (details.get("api_image"), details.get("caddy_image")):
                if isinstance(image, str) and image_id(image) is not None:
                    removed = subprocess.run(
                        ["docker", "image", "rm", image],
                        capture_output=True,
                        text=True,
                        check=False,
                        timeout=60,
                    )
                    cleanup = cleanup and removed.returncode == 0 and image_id(image) is None
            try:
                if details.get("before_resources") is not None:
                    cleanup = cleanup and docker_snapshot() == details["before_resources"]
                if cleanup:
                    cleanup = qualification.remove_private_root(workspace)
            except (OSError, RuntimeError, subprocess.TimeoutExpired):
                cleanup = False
        else:
            cleanup = workspace is None
        result["cleanup_verified"] = cleanup
        if not cleanup:
            result["status"] = "FAIL"
            result["cleanup_failure"] = "temporary recovery resources were not fully removed or unrelated Docker resources changed"
        elif result.get("status") == "PASS":
            result["cleanup_verified"] = True
    qualification.write_private_file(args.report, json.dumps(result, indent=2, sort_keys=True) + "\n")
    return 0 if result.get("status") == "PASS" and result.get("cleanup_verified") is True else 1


if __name__ == "__main__":
    raise SystemExit(main())
