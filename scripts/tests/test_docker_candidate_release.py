from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "docker_candidate_release", ROOT / "scripts/docker-candidate-release.py"
)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
SOURCE = "a" * 40
API_REF = "localhost/operatoros-api:candidate-" + SOURCE
CADDY_REF = "localhost/operatoros-caddy:candidate-" + SOURCE


class PrivateMaintenanceFileTests(unittest.TestCase):
    def test_inspects_container_owned_metadata_without_following_symlinks(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "backup.sqlite3"
            path.touch(mode=0o600)
            link = path.with_name("link")
            link.symlink_to(path)

            def inspect(command, *, timeout):
                self.assertEqual(command[:3], ["sudo", "-n", "--"])
                return subprocess.check_output(command[3:], text=True, timeout=timeout)

            with patch.object(release.qualification, "run", side_effect=inspect):
                release.verify_private_mode(path, 0o600)
                with self.assertRaisesRegex(ValueError, "link has an unexpected"):
                    release.verify_private_mode(link, 0o600)
                path.chmod(0o644)
                with self.assertRaisesRegex(ValueError, "backup.sqlite3 has an unexpected"):
                    release.verify_private_mode(path, 0o600)


class ComposeRuntimeIdentityTests(unittest.TestCase):
    def test_requires_runtime_identity_and_exact_persistent_mounts(self):
        with tempfile.TemporaryDirectory() as root:
            work = Path(root)
            data = work / "data"
            deploy = work / "deploy"
            caddyfile_path = deploy / "Caddyfile"
            configuration = {
                "services": {
                    "operatoros-api": {
                        "user": "1001:1000",
                        "volumes": [{"type": "bind", "source": str(data), "target": "/var/lib/operatoros/data"}],
                    },
                    "operatoros-caddy": {
                        "user": "1001:1000",
                        "volumes": [
                            {"type": "bind", "source": str(deploy / "caddy-data"), "target": "/data"},
                            {"type": "bind", "source": str(deploy / "caddy-config"), "target": "/config"},
                            {"type": "bind", "source": str(caddyfile_path), "target": "/etc/caddy/Caddyfile", "read_only": True},
                        ],
                    },
                },
            }
            release.verify_compose_runtime(configuration, data, deploy, caddyfile_path)
            configuration["services"]["operatoros-api"]["user"] = "1000:1000"
            with self.assertRaisesRegex(ValueError, "runtime identity"):
                release.verify_compose_runtime(configuration, data, deploy, caddyfile_path)
            configuration["services"]["operatoros-api"]["user"] = "1001:1000"
            configuration["services"]["operatoros-caddy"]["volumes"][2]["source"] = str(work / "other-Caddyfile")
            with self.assertRaisesRegex(ValueError, "Caddyfile mount"):
                release.verify_compose_runtime(configuration, data, deploy, caddyfile_path)
            configuration["services"]["operatoros-caddy"]["volumes"][2]["source"] = str(caddyfile_path)
            configuration["services"]["operatoros-caddy"]["volumes"][0]["read_only"] = True
            with self.assertRaisesRegex(ValueError, "data mount"):
                release.verify_compose_runtime(configuration, data, deploy, caddyfile_path)


class FreshSyntheticDatabaseBootstrapTests(unittest.TestCase):
    def test_bootstraps_the_fresh_database_with_the_candidate_image_offline(self):
        schema = "20261208_s61"
        with patch.object(release.qualification, "run", return_value=f"BOOTSTRAPPED {schema}") as run:
            release.bootstrap_fresh_synthetic_database(
                "candidate-api", Path("api.env"), Path("/synthetic/data"), schema
            )

        command = run.call_args.args[0]
        self.assertEqual(run.call_args.kwargs["timeout"], 120)
        self.assertEqual(command[:5], ["docker", "run", "--rm", "--network", "none"])
        self.assertIn("--read-only", command)
        self.assertIn("--user", command)
        self.assertEqual(command[command.index("--user") + 1], "1000:1000")
        self.assertIn("-v", command)
        self.assertEqual(
            command[command.index("-v") + 1],
            "/synthetic/data:/var/lib/operatoros/data:rw",
        )
        self.assertEqual(
            command[-4:],
            ["packages/db/src/db-cli.ts", "bootstrap", "--data-dir", "/var/lib/operatoros/data"],
        )

    def test_rejects_a_bootstrap_for_the_wrong_schema(self):
        with patch.object(release.qualification, "run", return_value="BOOTSTRAPPED 20261207_s60"):
            with self.assertRaisesRegex(release.qualification.QualificationFailure, "bootstrap_failed"):
                release.bootstrap_fresh_synthetic_database(
                    "candidate-api", Path("api.env"), Path("/synthetic/data"), "20261208_s61"
                )


class SupportedSyntheticUpgradeTests(unittest.TestCase):
    def test_prepares_the_exact_s60_fixture_in_the_candidate_image(self):
        with patch.object(
            release.qualification,
            "run",
            return_value="SYNTHETIC_S60_PREPARED 20261204_s60",
        ) as run:
            previous = release.prepare_synthetic_s60_database(
                "candidate-api", Path("api.env"), Path("/synthetic/data")
            )

        self.assertEqual(previous, "20261204_s60")
        command = run.call_args.args[0]
        self.assertEqual(command[:5], ["docker", "run", "--rm", "--network", "none"])
        self.assertIn("--read-only", command)
        self.assertEqual(command[command.index("--user") + 1], "1000:1000")
        self.assertEqual(command[command.index("-v") + 1], "/synthetic/data:/var/lib/operatoros/data:rw")
        self.assertIn("DROP TABLE inventory_label_settings", command[-1])
        self.assertIn("S60_SCHEMA_FINGERPRINT", command[-1])
        self.assertIn("schemaFingerprint(database.client)", command[-1])
        self.assertIn('from "/app/packages/db/src/index.ts"', command[-1])
        self.assertIn('from "/app/packages/db/src/manifest.ts"', command[-1])

    def test_rejects_an_unverified_s60_fixture(self):
        with patch.object(release.qualification, "run", return_value="SYNTHETIC_S60_PREPARED wrong"):
            with self.assertRaisesRegex(release.qualification.QualificationFailure, "synthetic_s60_preparation_failed"):
                release.prepare_synthetic_s60_database(
                    "candidate-api", Path("api.env"), Path("/synthetic/data")
                )

    def test_prepares_s60_and_verifies_it_against_the_current_status_cli(self):
        status = {
            "schema_head": "20261204_s60",
            "integrity": "ok",
            "quick_check": "ok",
            "foreign_key_violations": 0,
            "schema_checksum_valid": False,
            "file_size_bytes": 1234,
        }
        with (
            patch.object(
                release.qualification,
                "run",
                return_value="SYNTHETIC_S60_PREPARED 20261204_s60",
            ),
            patch.object(
                release.qualification,
                "synthetic_database_status",
                return_value=status,
            ) as database_status,
        ):
            previous, before = release.prepare_supported_synthetic_upgrade(
                "candidate-api",
                Path("api.env"),
                Path("/synthetic/data"),
                "20261208_s61",
            )

        self.assertEqual(previous, "20261204_s60")
        self.assertEqual(before, status)
        database_status.assert_called_once_with(
            Path("/synthetic/data"),
            "20261204_s60",
            as_root=True,
            cli_expected_schema="20261208_s61",
        )

    def test_runs_the_supported_operational_migration_in_an_isolated_container(self):
        with patch.object(release.qualification, "run", return_value="MIGRATED 20261208_s61") as run:
            release.migrate_synthetic_database(
                "candidate-api", Path("api.env"), Path("/synthetic/data"), "20261208_s61"
            )

        command = run.call_args.args[0]
        self.assertEqual(run.call_args.kwargs["timeout"], 120)
        self.assertIn("--network", command)
        self.assertEqual(command[command.index("--network") + 1], "none")
        self.assertIn("--read-only", command)
        self.assertEqual(command[command.index("--user") + 1], "1000:1000")
        self.assertIn(
            "OPERATOROS_OPERATIONAL_MIGRATION_WRAPPER=docker-deploy-v1",
            command,
        )
        self.assertEqual(
            command[-6:],
            [
                "packages/db/src/db-cli.ts",
                "migrate-operational",
                "--data-dir",
                "/var/lib/operatoros/data",
                "--authorize-target",
                "20261208_s61",
            ],
        )

    def test_rejects_a_noop_or_wrong_schema_upgrade_result(self):
        with patch.object(release.qualification, "run", return_value="NOOP 20261208_s61"):
            with self.assertRaisesRegex(release.qualification.QualificationFailure, "supported_synthetic_schema_upgrade_failed"):
                release.migrate_synthetic_database(
                    "candidate-api", Path("api.env"), Path("/synthetic/data"), "20261208_s61"
                )

    def test_attachment_verification_checks_database_reference_and_exact_bytes(self):
        source_sha = "b" * 40
        content = b"synthetic attachment bytes"
        digest = release.sha256(content)
        expected = {"sha256": digest, "size_bytes": len(content)}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            attachment = root / "upp-reports" / "sha256" / digest[:2] / digest
            attachment.parent.mkdir(parents=True)
            attachment.write_bytes(content)
            database = root / "operatoros.sqlite"
            connection = sqlite3.connect(database)
            try:
                connection.execute(
                    "CREATE TABLE staff_ptk_documents (id TEXT, file_sha256 TEXT, file_size_bytes INTEGER)"
                )
                connection.execute(
                    "INSERT INTO staff_ptk_documents VALUES (?, ?, ?)",
                    (f"docker-consumer-document-{source_sha[:12]}", digest, len(content)),
                )
                connection.commit()
            finally:
                connection.close()

            self.assertTrue(release.has_synthetic_attachment(root, source_sha, expected))
            attachment.write_bytes(content + b"tampered")
            self.assertFalse(release.has_synthetic_attachment(root, source_sha, expected))


def tar_bytes(files):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w") as archive:
        for name, content in sorted(files.items()):
            member = tarfile.TarInfo(name)
            member.size = len(content)
            member.mode = 0o644
            archive.addfile(member, io.BytesIO(content))
    return output.getvalue()


def fixture():
    api_config = json.dumps({
        "architecture": "amd64",
        "os": "linux",
        "config": {
            "User": "1001:1000",
            "Env": ["OPERATOROS_FRONTEND_DIR=/app/apps/web/build/client"],
            "Labels": {"org.opencontainers.image.revision": SOURCE},
        },
    }, sort_keys=True).encode()
    caddy_config = json.dumps({"architecture": "amd64", "os": "linux", "config": {"Labels": {}}}).encode()
    api_digest = "sha256:" + release.sha256(api_config)
    caddy_digest = "sha256:" + release.sha256(caddy_config)
    image_files = {
        "api-config.json": api_config,
        "api/layer.tar": b"synthetic api layer",
        "caddy-config.json": caddy_config,
        "caddy/layer.tar": b"synthetic caddy layer",
        "manifest.json": json.dumps([
            {"Config": "api-config.json", "RepoTags": [API_REF], "Layers": ["api/layer.tar"]},
            {"Config": "caddy-config.json", "RepoTags": [CADDY_REF], "Layers": ["caddy/layer.tar"]},
        ]).encode(),
    }
    images = tar_bytes(image_files)
    files = {
        "compose.env.example": b"OPERATOROS_API_IMAGE=replace\n",
        "deploy/docker/docker-compose.yml": b"environment:\n  - OPERATOROS_FRONTEND_DIR=/app/apps/web/build/client\n",
        "deploy/docker/Caddyfile": b":18088 { reverse_proxy operatoros-api:8090 }\n",
        "deploy/docker/api.env.example": b"AUTH_COOKIE_SECRET=replace\n",
        "docker-images.tar": images,
    }
    manifest = {
        "schema_version": 1,
        "source_commit": SOURCE,
        "rollback_fixture_commit": "b" * 40,
        "api_image": {"reference": API_REF, "config_digest": api_digest},
        "caddy_image": {
            "reference": CADDY_REF,
            "source_reference": release.qualification.CADDY_SOURCE_IMAGE,
            "config_digest": caddy_digest,
        },
        "runtime": {
            "bun": "1.4.5",
            "bun_binary_sha256": "d" * 64,
            "sqlite": "3.54.1",
            "sqlite_source_id": "synthetic source id",
            "fts5": True,
            "finding_status": "RESOLVED_BY_FIXED_VERSION",
        },
        "api_credentials": "not included; examples only",
        "files": [
            {"path": name, "size": len(content), "sha256": release.sha256(content)}
            for name, content in sorted(files.items())
        ],
    }
    files["manifest.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    return files, manifest, api_digest, caddy_digest


def report_pair(image_id, *, severity=None):
    findings = [] if severity is None else [{"Severity": severity, "VulnerabilityID": "CVE-SYNTHETIC"}]
    scan = {"Metadata": {"ImageID": image_id}, "Results": [{"Vulnerabilities": findings}]}
    sbom = {
        "bomFormat": "CycloneDX",
        "metadata": {"component": {"properties": [{"name": "aquasecurity:trivy:ImageID", "value": image_id}]}},
        "components": [],
    }
    return json.dumps(scan).encode(), json.dumps(sbom).encode()


def database_evidence():
    checked = datetime.now(timezone.utc)
    return {
        "version": 2,
        "updated_at": (checked - timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
        "next_update": (checked + timedelta(hours=12)).isoformat().replace("+00:00", "Z"),
        "downloaded_at": (checked - timedelta(minutes=1)).isoformat().replace("+00:00", "Z"),
        "checked_at": checked.isoformat().replace("+00:00", "Z"),
    }


class DockerCandidateReleaseTests(unittest.TestCase):
    def test_synthetic_attachment_fixture_preserves_referenced_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary)
            expected_schema = release.qualification.make_synthetic_database(data_dir)
            attachment = release.add_synthetic_attachment(data_dir, SOURCE)
            database = data_dir / "operatoros.sqlite"
            connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True)
            try:
                rows = connection.execute(
                    "SELECT file_sha256,file_size_bytes FROM staff_ptk_documents"
                ).fetchall()
                violations = connection.execute("PRAGMA foreign_key_check").fetchall()
            finally:
                connection.close()
            path = data_dir / "upp-reports" / "sha256" / attachment["sha256"][:2] / attachment["sha256"]
            self.assertEqual(rows, [(attachment["sha256"], attachment["size_bytes"])])
            self.assertEqual(violations, [])
            self.assertEqual(path.stat().st_size, attachment["size_bytes"])
            self.assertEqual(release.sha256(path.read_bytes()), attachment["sha256"])
            self.assertEqual(
                release.qualification.synthetic_database_status(data_dir, expected_schema)["schema_head"],
                expected_schema,
            )

    def test_refreshes_and_records_trivy_database_identity(self):
        now = datetime.now(timezone.utc)
        metadata = {
            "Version": 2,
            "UpdatedAt": (now - timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
            "NextUpdate": (now + timedelta(hours=12)).isoformat().replace("+00:00", "Z"),
            "DownloadedAt": (now - timedelta(minutes=1)).isoformat().replace("+00:00", "Z"),
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / "cache"
            diagnostics = root / "candidate"
            diagnostics.mkdir()

            def refresh(command, *, capture_output, text, check, timeout):
                self.assertEqual(command[-2:], ["image", "--download-db-only"])
                self.assertIn(release.SCANNER, command)
                database_dir = cache / "db"
                database_dir.mkdir(parents=True)
                (database_dir / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
                return subprocess.CompletedProcess(command, 0, "", "")

            with patch.object(release.subprocess, "run", side_effect=refresh):
                evidence = release.refresh_vulnerability_database(cache, diagnostics)

        self.assertEqual(evidence["version"], 2)
        self.assertEqual(evidence["updated_at"], metadata["UpdatedAt"])
        self.assertEqual(evidence["downloaded_at"], metadata["DownloadedAt"])
        self.assertTrue(evidence["next_update"] > evidence["checked_at"])

    def test_rescan_keeps_archive_immutable_and_records_new_findings(self):
        files, manifest, api_digest, caddy_digest = fixture()

        signed_files, _ = release.collect_security_evidence(
            files, manifest, SOURCE, "Version: synthetic", database_evidence(),
            lambda role, archive, image_id: report_pair(image_id),
        )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / "candidate.tar"
            release.write_archive(archive, signed_files)
            original_archive = archive.read_bytes()
            scanner_version = subprocess.CompletedProcess([], 0, "Version: synthetic\n", "")
            for finding in (None, "HIGH"):
                report_path = root / f"rescan-{finding or 'clean'}.json"
                expected_digest = {
                    "api": api_digest,
                    "caddy": caddy_digest,
                }

                def rescan(role, *_args):
                    scan_bytes, sbom_bytes = report_pair(
                        expected_digest[role], severity=finding if role == "caddy" else None
                    )
                    reports = _args[1]
                    reports.mkdir(parents=True, exist_ok=True)
                    (reports / "scan.json").write_bytes(scan_bytes)
                    (reports / "sbom.cdx.json").write_bytes(sbom_bytes)
                    return scan_bytes, sbom_bytes

                with self.subTest(finding=finding), patch.object(
                    release.subprocess, "run", return_value=scanner_version
                ), patch.object(
                    release, "refresh_vulnerability_database", return_value=database_evidence()
                ), patch.object(release, "run_trivy", side_effect=rescan):
                    result = release.rescan_archive(archive, SOURCE, report_path)
                    self.assertEqual(result["status"], "PASS" if finding is None else "FAIL")
                    self.assertEqual(archive.read_bytes(), original_archive)
                    saved_report = json.loads(report_path.read_text(encoding="utf-8"))
                    self.assertEqual(saved_report["status"], result["status"])
                    if finding is None:
                        self.assertEqual(saved_report["images"]["api"]["config_digest"], api_digest)
                        for role in ("api", "caddy"):
                            image = saved_report["images"][role]
                            scan_path = root / image["scan_report_path"]
                            sbom_path = root / image["sbom_report_path"]
                            self.assertEqual(release.sha256(scan_path.read_bytes()), image["scan_sha256"])
                            self.assertEqual(release.sha256(sbom_path.read_bytes()), image["sbom_sha256"])
                    else:
                        self.assertIn("unresolved HIGH/CRITICAL", saved_report["failure"])
                        self.assertEqual(saved_report["vulnerability_database"]["version"], 2)
                        release.validate_vulnerability_database(saved_report["vulnerability_database"])
                        diagnostics = root / "release-diagnostics"
                        self.assertTrue((diagnostics / "caddy-scan.json").is_file())
                        self.assertTrue((diagnostics / "caddy-sbom.cdx.json").is_file())

    def test_finalization_report_records_trivy_database_freshness(self):
        files, _manifest, api_digest, caddy_digest = fixture()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / "candidate.tar"
            release.write_archive(archive, files)
            report_path = root / "compose-rehearsal.json"
            report_path.write_text(json.dumps({"artifact": {"sha256": "pending"}}), encoding="utf-8")
            scanner = subprocess.CompletedProcess([], 0, "Version: synthetic\n", "")
            database = database_evidence()

            def scan(role, _image_archive, report_dir, *_args):
                expected_digest = api_digest if role == "api" else caddy_digest
                scan_json, sbom_json = report_pair(expected_digest)
                report_dir.mkdir(parents=True, exist_ok=True)
                (report_dir / "scan.json").write_bytes(scan_json)
                (report_dir / "sbom.cdx.json").write_bytes(sbom_json)
                return scan_json, sbom_json

            with patch.object(release.subprocess, "run", return_value=scanner), patch.object(
                release, "refresh_vulnerability_database", return_value=database
            ), patch.object(release, "run_trivy", side_effect=scan):
                release.finalize(archive, SOURCE, report_path)

            summary = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertEqual(summary["security_evidence"]["vulnerability_database"], database)


    def test_verifies_config_digests_from_docker_save_archive(self):
        files, manifest, api_digest, caddy_digest = fixture()

        digests = release.verify_docker_image_identities(
            files["docker-images.tar"], manifest["api_image"], manifest["caddy_image"]
        )

        self.assertEqual(digests[API_REF][1], api_digest)
        self.assertEqual(digests[CADDY_REF][1], caddy_digest)

    def test_image_digests_command_reports_saved_config_hashes(self):
        files, _manifest, api_digest, caddy_digest = fixture()
        with tempfile.TemporaryDirectory() as temporary:
            archive_path = Path(temporary) / "docker-images.tar"
            archive_path.write_bytes(files["docker-images.tar"])
            output = io.StringIO()
            with redirect_stdout(output):
                status = release.main([
                    "image-digests", str(archive_path), API_REF, CADDY_REF
                ])

        self.assertEqual(status, 0)
        report = json.loads(output.getvalue())
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["config_digests"][API_REF], api_digest)
        self.assertEqual(report["config_digests"][CADDY_REF], caddy_digest)

    def test_rejects_manifest_digest_that_differs_from_saved_config(self):
        files, manifest, _api_digest, _caddy_digest = fixture()
        manifest["api_image"]["config_digest"] = "sha256:" + "e" * 64

        with self.assertRaisesRegex(ValueError, "API image config digest does not match the archive"):
            release.verify_docker_image_identities(
                files["docker-images.tar"], manifest["api_image"], manifest["caddy_image"]
            )

    def test_binds_sbom_and_scan_to_both_exact_images(self):
        files, manifest, api_digest, caddy_digest = fixture()

        def scan(role, archive, expected_id):
            self.assertIn("manifest.json", release.read_tar_files(archive))
            expected = api_digest if role == "api" else caddy_digest
            self.assertEqual(expected_id, expected)
            return report_pair(expected_id)

        packaged, final_manifest = release.collect_security_evidence(
            files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
        )

        self.assertEqual(set(final_manifest["security_evidence"]["images"]), {"api", "caddy"})
        self.assertEqual(final_manifest["security_evidence"]["images"]["api"]["config_digest"], api_digest)
        self.assertEqual(final_manifest["security_evidence"]["images"]["caddy"]["config_digest"], caddy_digest)
        release.validate_manifest(packaged, SOURCE, require_security=True)
        release.validate_security_reports(packaged, final_manifest)

    def test_rejects_a_report_for_a_different_image(self):
        files, manifest, _api_digest, _caddy_digest = fixture()

        def scan(_role, _archive, _expected_id):
            return report_pair("sha256:" + "e" * 64)

        with self.assertRaisesRegex(ValueError, "Trivy scan image identity mismatch"):
            release.collect_security_evidence(
                files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
            )

    def test_rejects_high_severity_findings(self):
        files, manifest, _api_digest, _caddy_digest = fixture()

        def scan(role, _archive, expected_id):
            return report_pair(expected_id, severity="HIGH" if role == "caddy" else None)

        with self.assertRaisesRegex(ValueError, "unresolved HIGH/CRITICAL"):
            release.collect_security_evidence(
                files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
            )

    def test_rejects_missing_stale_expired_and_timezone_free_database_evidence(self):
        current = database_evidence()
        raw = {
            "Version": 2,
            "UpdatedAt": current["updated_at"],
            "NextUpdate": current["next_update"],
            "DownloadedAt": current["downloaded_at"],
        }
        self.assertEqual(
            release.normalize_vulnerability_database(raw, checked_at=datetime.fromisoformat(current["checked_at"].replace("Z", "+00:00"))),
            current,
        )
        invalid = [
            {key: value for key, value in raw.items() if key != "NextUpdate"},
            raw | {"DownloadedAt": "2026-12-18T00:00:00Z"},
            raw | {"NextUpdate": "2020-01-01T00:00:00Z"},
            raw | {"UpdatedAt": "2026-12-19T09:00:00"},
        ]
        for metadata in invalid:
            with self.subTest(metadata=metadata):
                with self.assertRaises(ValueError):
                    release.normalize_vulnerability_database(metadata, checked_at=datetime.fromisoformat(current["checked_at"].replace("Z", "+00:00")))

    def test_verification_rejects_a_candidate_whose_database_has_expired(self):
        files, manifest, _api_digest, _caddy_digest = fixture()

        def scan(_role, _archive, expected_id):
            return report_pair(expected_id)

        packaged, final_manifest = release.collect_security_evidence(
            files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
        )
        final_manifest["security_evidence"]["vulnerability_database"]["next_update"] = "2020-01-01T00:00:00Z"
        packaged["manifest.json"] = (json.dumps(final_manifest, indent=2, sort_keys=True) + "\n").encode()
        with tempfile.TemporaryDirectory() as temporary:
            archive_path = Path(temporary) / "candidate.tar"
            release.write_archive(archive_path, packaged)
            with self.assertRaisesRegex(ValueError, "past its next-update deadline"):
                release.verify_archive(archive_path, SOURCE)

    def test_candidate_verification_rejects_a_stale_database_download(self):
        evidence = database_evidence()
        now = datetime.now(timezone.utc)
        evidence["downloaded_at"] = (now - timedelta(hours=3)).isoformat().replace("+00:00", "Z")
        evidence["checked_at"] = (now - timedelta(hours=2, minutes=59)).isoformat().replace("+00:00", "Z")
        evidence["updated_at"] = (now - timedelta(hours=4)).isoformat().replace("+00:00", "Z")

        with self.assertRaisesRegex(ValueError, "stale at candidate verification"):
            release.validate_vulnerability_database(evidence)

    def test_verifies_archive_checksum_and_embedded_report_hashes(self):
        files, manifest, api_digest, caddy_digest = fixture()

        def scan(_role, _archive, expected_id):
            return report_pair(expected_id)

        packaged, _ = release.collect_security_evidence(
            files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
        )
        with tempfile.TemporaryDirectory() as temporary:
            archive_path = Path(temporary) / "candidate.tar"
            release.write_archive(archive_path, packaged)
            _payload, verified, digest = release.verify_archive(archive_path, SOURCE)
            self.assertEqual(digest, release.sha256(archive_path.read_bytes()))
            self.assertEqual(verified["api_image"]["config_digest"], api_digest)
            self.assertEqual(verified["caddy_image"]["config_digest"], caddy_digest)
            with archive_path.open("ab") as archive:
                archive.write(b"tampered")
            with self.assertRaisesRegex(ValueError, "checksum sidecar mismatch"):
                release.verify_archive(archive_path, SOURCE)

    def test_rejects_database_files_in_release_archive(self):
        files, manifest, _api_digest, _caddy_digest = fixture()
        files["operatoros.sqlite"] = b"synthetic"
        manifest["files"].append({
            "path": "operatoros.sqlite",
            "size": len(files["operatoros.sqlite"]),
            "sha256": release.sha256(files["operatoros.sqlite"]),
        })
        files["manifest.json"] = json.dumps(manifest).encode()
        with self.assertRaisesRegex(ValueError, "private environment or database"):
            release.validate_manifest(files, SOURCE, require_security=False)


class DockerCandidateAttestationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.archive = self.root / "operatoros-docker-candidate.tar"
        self.archive.write_bytes(b"synthetic candidate")
        self.bundle = self.root / (self.archive.name + ".attestation.jsonl")
        self.trusted_root = self.root / (self.archive.name + ".trusted-root.jsonl")
        self.bundle.write_text('{"dsseEnvelope":{}}\n', encoding="utf-8")
        self.trusted_root.write_text('{"trustedRoot":{}}\n', encoding="utf-8")

    def tearDown(self):
        self.temporary.cleanup()

    def test_verifies_offline_provenance_with_exact_repository_workflow_and_source(self):
        with (
            patch.dict(release.os.environ, {"GH_TOKEN": "synthetic-secret", "GITHUB_TOKEN": "synthetic-secret"}),
            patch.object(
                release.subprocess,
                "run",
                return_value=subprocess.CompletedProcess([], 0, "verified", ""),
            ) as run,
        ):
            evidence = release.verify_attestation(self.archive, SOURCE)

        command = run.call_args.args[0]
        environment = run.call_args.kwargs["env"]
        for expected in (
            "--repo", "daoistmadness/operatoros",
            "--signer-workflow", "daoistmadness/operatoros/.github/workflows/ci.yml",
            "--signer-digest", SOURCE,
            "--source-ref", "refs/heads/main",
            "--source-digest", SOURCE,
            "--cert-oidc-issuer", "https://token.actions.githubusercontent.com",
            "--deny-self-hosted-runners",
            "--bundle", str(self.bundle),
            "--custom-trusted-root", str(self.trusted_root),
        ):
            self.assertIn(expected, command)
        self.assertNotIn("--signer-repo", command)
        self.assertEqual(evidence["archive_sha256"], release.sha256(self.archive.read_bytes()))
        self.assertEqual(evidence["source_commit"], SOURCE)
        self.assertNotIn("GH_TOKEN", environment)
        self.assertNotIn("GITHUB_TOKEN", environment)

    def test_rejects_missing_attestation_bundle(self):
        self.bundle.unlink()
        with self.assertRaisesRegex(ValueError, "attestation bundle is missing"):
            release.verify_attestation(self.archive, SOURCE)

    def test_rejects_symlinked_trusted_root(self):
        self.trusted_root.unlink()
        target = self.root / "untrusted-root.jsonl"
        target.write_text('{"trustedRoot":{}}\n', encoding="utf-8")
        self.trusted_root.symlink_to(target)
        with self.assertRaisesRegex(ValueError, "trusted root is not a bounded regular file"):
            release.verify_attestation(self.archive, SOURCE)

    def test_rejects_failed_github_provenance_verification(self):
        with patch.object(
            release.subprocess,
            "run",
            return_value=subprocess.CompletedProcess([], 1, "", "verification failed"),
        ):
            with self.assertRaisesRegex(ValueError, "GitHub provenance verification failed"):
                release.verify_attestation(self.archive, SOURCE)

    def test_extract_requires_a_new_destination(self):
        files, manifest, _api_digest, _caddy_digest = fixture()

        def scan(_role, _archive, expected_id):
            return report_pair(expected_id)

        packaged, _ = release.collect_security_evidence(
            files, manifest, SOURCE, "Version: synthetic", database_evidence(), scan
        )
        with tempfile.TemporaryDirectory() as temporary:
            archive_path = Path(temporary) / "candidate.tar"
            release.write_archive(archive_path, packaged)
            destination = Path(temporary) / "extract"
            result = release.extract_candidate(archive_path, SOURCE, destination)
            self.assertEqual(result["source_commit"], SOURCE)
            self.assertTrue((destination / "deploy/docker/Caddyfile").is_file())
            self.assertFalse((destination / "client").exists())
            self.assertEqual(stat.S_IMODE((destination / "deploy").stat().st_mode), 0o700)
            with self.assertRaisesRegex(ValueError, "already exists"):
                release.extract_candidate(archive_path, SOURCE, destination)

    def test_rejects_a_separate_static_client_bundle(self):
        files, manifest, _api_digest, _caddy_digest = fixture()
        files["client/index.html"] = b"legacy client"
        manifest["files"].append({
            "path": "client/index.html",
            "size": len(files["client/index.html"]),
            "sha256": release.sha256(files["client/index.html"]),
        })
        files["manifest.json"] = json.dumps(manifest).encode()
        with self.assertRaisesRegex(ValueError, "separate static client bundle"):
            release.validate_manifest(files, SOURCE, require_security=False)

    def test_consumer_refuses_to_run_outside_a_matching_hosted_candidate_event(self):
        with tempfile.TemporaryDirectory() as temporary, patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "GitHub-hosted candidate event"):
                release.consume_archive(
                    Path(temporary) / "candidate.tar",
                    SOURCE,
                    Path(temporary) / "consumer-report.json",
                )

    def test_consumer_accepts_matching_automatic_candidate_events(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary).resolve()
            missing_archive = runner_temp / "missing-candidate.tar"
            for event, ref in (
                ("pull_request", "refs/pull/510/merge"),
                ("merge_group", "refs/heads/gh-readonly-queue/main/pr-510-abc123"),
                ("push", "refs/heads/main"),
                ("workflow_dispatch", "refs/heads/main"),
                ("workflow_call", "refs/heads/main"),
            ):
                with self.subTest(event=event), patch.dict(
                    os.environ,
                    {
                        "GITHUB_ACTIONS": "true",
                        "RUNNER_ENVIRONMENT": "github-hosted",
                        "GITHUB_EVENT_NAME": event,
                        "GITHUB_SHA": SOURCE,
                        "GITHUB_REF": ref,
                        "GITHUB_RUN_ID": "50278092383",
                        "RUNNER_TEMP": str(runner_temp),
                    },
                    clear=True,
                ):
                    result = release.consume_archive(
                        missing_archive,
                        SOURCE,
                        runner_temp / f"{event}-consumer-report.json",
                    )
                    self.assertEqual(result["failure_stage"], "candidate_archive_verification")

    def test_consumer_rejects_wrong_sha_event_ref_and_runner(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = str(Path(temporary).resolve())
            base = {
                "GITHUB_ACTIONS": "true",
                "RUNNER_ENVIRONMENT": "github-hosted",
                "GITHUB_EVENT_NAME": "pull_request",
                "GITHUB_SHA": SOURCE,
                "GITHUB_REF": "refs/pull/510/merge",
                "RUNNER_TEMP": runner_temp,
            }
            invalid_contexts = (
                {"GITHUB_EVENT_NAME": "pull_request_target"},
                {"GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/develop"},
                {"GITHUB_EVENT_NAME": "pull_request", "GITHUB_REF": "refs/heads/main"},
                {"GITHUB_EVENT_NAME": "merge_group", "GITHUB_REF": "refs/heads/main"},
                {"GITHUB_SHA": "b" * 40},
                {"RUNNER_ENVIRONMENT": "self-hosted"},
            )
            for invalid in invalid_contexts:
                with self.subTest(invalid=invalid), patch.dict(os.environ, base | invalid, clear=True):
                    with self.assertRaisesRegex(ValueError, "matching GitHub-hosted candidate event"):
                        release.consume_archive(
                            Path(temporary) / "missing-candidate.tar",
                            SOURCE,
                            Path(temporary) / "consumer-report.json",
                        )

    def test_trivy_failure_retains_bounded_diagnostics_only_on_failure(self):
        with tempfile.TemporaryDirectory() as temporary:
            candidate_root = Path(temporary)
            input_path = candidate_root / "api.docker.tar"
            input_path.write_bytes(b"synthetic archive")
            reports = candidate_root / "reports"
            cache = candidate_root / "cache"
            self.assertFalse((candidate_root / "release-diagnostics").exists())

            with patch.object(
                release.subprocess,
                "run",
                return_value=release.subprocess.CompletedProcess(
                    args=[], returncode=1, stdout="scan output", stderr="scan error"
                ),
            ):
                with self.assertRaisesRegex(ValueError, "Trivy scan failed"):
                    release.run_trivy("api", input_path, reports, cache, candidate_root)

            diagnostics = candidate_root / "release-diagnostics"
            self.assertEqual(stat.S_IMODE(diagnostics.stat().st_mode), 0o700)
            diagnostic = diagnostics / "api-scan.json.log"
            self.assertEqual(diagnostic.read_text(encoding="utf-8"), "scan output\nscan error")

    def test_trivy_timeout_retains_a_sanitized_diagnostic(self):
        with tempfile.TemporaryDirectory() as temporary:
            candidate_root = Path(temporary)
            input_path = candidate_root / "api.docker.tar"
            input_path.write_bytes(b"synthetic archive")

            with patch.object(
                release.subprocess,
                "run",
                side_effect=release.subprocess.TimeoutExpired(cmd=["docker"], timeout=900),
            ):
                with self.assertRaisesRegex(ValueError, "scan timed out for api"):
                    release.run_trivy(
                        "api", input_path, candidate_root / "reports", candidate_root / "cache", candidate_root
                    )

            diagnostic = candidate_root / "release-diagnostics/api-scan-timeout.log"
            self.assertEqual(
                diagnostic.read_text(encoding="utf-8"),
                "pinned Trivy image scan exceeded its 900-second timeout\n",
            )

    def test_persistence_marker_round_trips_without_changing_the_schema(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary)
            database = data_dir / "operatoros.sqlite"
            connection = sqlite3.connect(database)
            try:
                connection.execute(
                    "CREATE TABLE operations_audit_events ("
                    "event_id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, actor_role TEXT NOT NULL, "
                    "capability TEXT NOT NULL, entity_type TEXT NOT NULL, entity_reference TEXT NOT NULL, "
                    "operation TEXT NOT NULL, risk_level TEXT NOT NULL, source TEXT NOT NULL, "
                    "success INTEGER NOT NULL, metadata TEXT NOT NULL, schema_version TEXT NOT NULL)"
                )
            finally:
                connection.close()
            marker = release.add_persistence_marker(data_dir, SOURCE)
            self.assertTrue(release.has_persistence_marker(data_dir, marker, SOURCE))
            self.assertFalse(release.has_persistence_marker(data_dir, marker, "b" * 40))

    def test_persistence_marker_root_delegation(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary)
            with patch.object(
                release.subprocess,
                "run",
                return_value=release.subprocess.CompletedProcess(args=[], returncode=0, stdout="1\n"),
            ) as mocked:
                self.assertTrue(release.has_persistence_marker(data_dir, "m1", SOURCE, as_root=True))
                self.assertIn("sudo", mocked.call_args[0][0])


if __name__ == "__main__":
    unittest.main()
