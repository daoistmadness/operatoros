import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "docker_candidate_qualification", ROOT / "scripts/docker-candidate-qualification.py"
)
qualification = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qualification)


class DockerCandidatePathTests(unittest.TestCase):
    def test_interruption_helper_terminates_the_process_group_after_marker(self):
        with tempfile.TemporaryDirectory() as temporary:
            marker = Path(temporary) / "pointer-updated.marker"
            env = dict(os.environ, OPERATOROS_TEST_MARKER=str(marker))
            started = time.monotonic()

            completed, marker_observed = qualification.interrupt_process_group_after_marker(
                [
                    "bash",
                    "-c",
                    "printf 'pointer-updated\\n' > \"$OPERATOROS_TEST_MARKER\"; sleep 600",
                ],
                env=env,
                marker=marker,
                marker_timeout=2,
            )

            self.assertTrue(marker_observed)
            self.assertEqual(marker.read_text(encoding="utf-8"), "pointer-updated\n")
            self.assertIn(completed.returncode, (-15, 143))
            self.assertLess(time.monotonic() - started, 5)

    def test_interruption_helper_refuses_a_preexisting_marker(self):
        with tempfile.TemporaryDirectory() as temporary:
            marker = Path(temporary) / "pointer-updated.marker"
            marker.write_text("stale\n", encoding="utf-8")

            with self.assertRaisesRegex(
                qualification.QualificationFailure,
                "canonical_rollback_interruption_marker_preexisting",
            ):
                qualification.interrupt_process_group_after_marker(
                    ["bash", "-c", "exit 0"], env=dict(os.environ), marker=marker
                )

    def test_rollback_rehearsal_distinguishes_compatible_from_migration_candidates(self):
        self.assertEqual(
            qualification.rollback_rehearsal_mode("schema-2", "schema-2"),
            "compatible_previous_release",
        )
        self.assertEqual(
            qualification.rollback_rehearsal_mode("schema-2", "schema-1"),
            "incompatible_previous_release",
        )

    def test_container_state_must_be_running_for_continuity_evidence(self):
        with patch.object(qualification, "run", return_value="running") as inspect:
            self.assertTrue(qualification.container_is_running("operatoros-api"))
        self.assertEqual(
            inspect.call_args.args[0],
            ["docker", "inspect", "--format", "{{.State.Status}}", "operatoros-api"],
        )

        with patch.object(qualification, "run", return_value="exited"):
            self.assertFalse(qualification.container_is_running("operatoros-api"))

        with patch.object(qualification, "run", return_value="unknown"):
            with self.assertRaisesRegex(
                qualification.QualificationFailure,
                "container_state_invalid",
            ):
                qualification.container_is_running("operatoros-api")

    def test_build_failure_log_tail_is_bounded_and_redacts_secrets(self):
        with tempfile.TemporaryDirectory() as temporary:
            log_path = Path(temporary) / "build.log"
            log_path.write_text(
                "old line\n"
                + "ordinary diagnostic\n" * 45
                + "token=synthetic-secret-sentinel\n"
                + "Authorization: Basic synthetic-auth-sentinel\n"
                + "GITHUB_TOKEN=synthetic-gh-token\n"
                + "request https://user:password@registry.example/path?access_token=another-secret\n",
                encoding="utf-8",
            )

            tail = qualification.build_failure_log_tail(log_path)

        self.assertLessEqual(len(tail.splitlines()), qualification.BUILD_FAILURE_LOG_LINES)
        self.assertLessEqual(max(map(len, tail.splitlines())), qualification.BUILD_FAILURE_LINE_CHARS)
        self.assertNotIn("synthetic-secret-sentinel", tail)
        self.assertNotIn("synthetic-auth-sentinel", tail)
        self.assertNotIn("synthetic-gh-token", tail)
        self.assertNotIn("password", tail)
        self.assertNotIn("another-secret", tail)
        self.assertIn("token=[REDACTED]", tail)
        self.assertIn("https://[REDACTED]", tail)

    def test_application_image_requires_the_current_inventory_migration_source(self):
        with patch.object(qualification, "run") as command:
            qualification.verify_application_image("localhost/operatoros-api:synthetic")

        contract = command.call_args.args[0][-1]
        self.assertIn("test -f /app/packages/db/src/s58-migration.sql", contract)

    def test_caddy_candidate_build_uses_pinned_base_and_fixed_alpine_packages(self):
        image = "localhost/operatoros-caddy:candidate"
        source = "a" * 40
        self.assertEqual(
            qualification.caddy_build_command(image, source),
            [
                "docker",
                "build",
                "--pull",
                "--platform=linux/amd64",
                "--build-arg",
                f"CADDY_SOURCE_IMAGE={qualification.CADDY_SOURCE_IMAGE}",
                "--build-arg",
                f"VCS_REF={source}",
                "--file",
                "deploy/docker/Containerfile.caddy",
                "--tag",
                image,
                ".",
            ],
        )

        containerfile = (ROOT / "deploy/docker/Containerfile.caddy").read_text(
            encoding="utf-8"
        )
        self.assertIn("FROM ${CADDY_SOURCE_IMAGE}", containerfile)
        for package in (
            "busybox=1.37.0-r35",
            "busybox-binsh=1.37.0-r35",
            "ssl_client=1.37.0-r35",
            "libcrypto3=3.5.10-r0",
            "libssl3=3.5.10-r0",
        ):
            self.assertIn(package, containerfile)

        for stale_pin in (
            "busybox=1.37.0-r31",
            "busybox-binsh=1.37.0-r31",
            "ssl_client=1.37.0-r31",
            "busybox=1.37.0-r32",
            "busybox-binsh=1.37.0-r32",
            "ssl_client=1.37.0-r32",
        ):
            self.assertNotIn(stale_pin, containerfile)

    def test_api_candidate_busybox_pins_enforce_the_cve_fixed_version_floor(self):
        containerfile = (ROOT / "deploy/docker/Containerfile.api").read_text(encoding="utf-8")
        self.assertIn("RUN apk --force-refresh update \\\n    && apk add --no-cache \\", containerfile)
        self.assertIn("&& rm -rf /var/cache/apk/*", containerfile)
        for minimum_pin in (
            "'busybox>=1.37.0-r35'",
            "'busybox-binsh>=1.37.0-r35'",
            "'ssl_client>=1.37.0-r35'",
        ):
            self.assertIn(minimum_pin, containerfile)

        for exact_pin in (
            "busybox=1.37.0-r35",
            "busybox-binsh=1.37.0-r35",
            "ssl_client=1.37.0-r35",
            "busybox=1.37.0-r32",
            "busybox-binsh=1.37.0-r32",
            "ssl_client=1.37.0-r32",
            "busybox=1.37.0-r31",
            "busybox-binsh=1.37.0-r31",
            "ssl_client=1.37.0-r31",
        ):
            self.assertNotIn(exact_pin, containerfile)

    def test_compose_commands_enable_local_profile_by_default(self):
        command = qualification.compose_command(
            "synthetic-project", Path("compose.env"), Path("compose.override.yml"), "config", "--quiet"
        )
        self.assertIn(["--profile", "local"], [command[index:index + 2] for index in range(len(command) - 1)])

    def test_rollback_image_schema_preflight_is_read_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            api_env = Path(temporary) / "api.env"
            data_dir = Path(temporary) / "data"
            api_env.write_text("synthetic\n", encoding="utf-8")
            data_dir.mkdir()
            with patch.object(qualification, "run", return_value="20261027_s57") as schema_version, patch.object(
                qualification.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(
                    args=[], returncode=1, stdout="", stderr="DATABASE_MIGRATION_REQUIRED: expected 20261027_s57"
                ),
            ) as validation:
                outcome = qualification.validate_rollback_image_database(
                    "localhost/operatoros-api:previous",
                    api_env,
                    data_dir,
                    "20261203_s58",
                )

        self.assertEqual(outcome, {"schema": "20261027_s57", "disposition": "REJECTED_INCOMPATIBLE"})
        command = schema_version.call_args.args[0]
        self.assertIn("--network", command)
        self.assertIn("none", command)
        self.assertIn("--read-only", command)
        self.assertTrue(any(value.endswith(":/var/lib/operatoros/data:ro") for value in command))
        self.assertTrue(any("db-cli.ts" in value for value in validation.call_args.args[0]))

    def test_rollback_image_must_validate_when_schema_is_compatible(self):
        with tempfile.TemporaryDirectory() as temporary:
            api_env = Path(temporary) / "api.env"
            data_dir = Path(temporary) / "data"
            api_env.write_text("synthetic\n", encoding="utf-8")
            data_dir.mkdir()
            with patch.object(qualification, "run", return_value="20261203_s58"), patch.object(
                qualification.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(
                    args=[], returncode=0, stdout="VALID 20261203_s58", stderr=""
                ),
            ):
                outcome = qualification.validate_rollback_image_database(
                    "localhost/operatoros-api:previous",
                    api_env,
                    data_dir,
                    "20261203_s58",
                )

        self.assertEqual(outcome, {"schema": "20261203_s58", "disposition": "COMPATIBLE"})

    def test_rollback_release_fixture_binds_source_images_and_schema(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            compose_source = root / "source"
            compose_source.mkdir()
            for name in ("docker-compose.yml", "Caddyfile", "api.env.example"):
                (compose_source / name).write_text(f"synthetic {name}\n", encoding="utf-8")
            release_dir = root / "deploy/releases/previous"

            qualification.write_release_fixture(
                release_dir,
                source="a" * 40,
                api_image="localhost/operatoros-api:previous",
                caddy_image="localhost/operatoros-caddy:previous",
                schema="20261208_s61",
                compose_source=compose_source,
            )

            manifest = json.loads((release_dir / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["source_commit"], "a" * 40)
            self.assertEqual(manifest["database_schema_version"], "20261208_s61")
            self.assertEqual(manifest["api_image"]["reference"], "localhost/operatoros-api:previous")
            self.assertEqual(manifest["caddy_image"]["reference"], "localhost/operatoros-caddy:previous")
            self.assertEqual((release_dir / ".schema_version").read_text(encoding="utf-8"), "20261208_s61\n")
            self.assertEqual(
                (release_dir / "deploy/docker/docker-compose.yml").read_text(encoding="utf-8"),
                "synthetic docker-compose.yml\n",
            )

    def test_compose_teardown_enables_every_started_profile(self):
        command = qualification.compose_down_command(
            "synthetic-project", Path("compose.env"), Path("compose.override.yml")
        )
        profile_pairs = [
            command[index:index + 2]
            for index in range(len(command) - 1)
            if command[index] == "--profile"
        ]

        self.assertEqual(profile_pairs, [["--profile", "local"], ["--profile", "cloudflare"]])
        self.assertEqual(command[-4:], ["down", "--remove-orphans", "--timeout", "20"])

    def test_compose_template_keeps_tunnel_opt_in_and_without_host_ports(self):
        compose = (ROOT / "deploy/docker/docker-compose.yml").read_text(encoding="utf-8")
        tunnel = compose.split("  operatoros-cloudflared:\n", 1)[1].split("\nnetworks:\n", 1)[0]
        self.assertIn("profiles: [cloudflare]", tunnel)
        self.assertIn("operatoros-tunnel-origin", tunnel)
        self.assertIn("operatoros-tunnel-egress", tunnel)
        self.assertNotIn("ports:", tunnel)
        self.assertIn("create_host_path: false", tunnel)
        self.assertIn("internal: true", compose.split("  operatoros-tunnel-origin:\n", 1)[1])
        self.assertIn("profiles: [local]", compose.split("  operatoros-caddy:\n", 1)[1].split("\n  operatoros-cloudflared:", 1)[0])

    def test_compose_proxy_peers_use_exact_static_addresses(self):
        compose = (ROOT / "deploy/docker/docker-compose.yml").read_text(encoding="utf-8")
        api = compose.split("  operatoros-api:\n", 1)[1].split("\n  operatoros-caddy:", 1)[0]
        caddy = compose.split("  operatoros-caddy:\n", 1)[1].split("\n  operatoros-cloudflared:", 1)[0]
        cloudflared = compose.split("  operatoros-cloudflared:\n", 1)[1].split("\nnetworks:\n", 1)[0]
        api_env = (ROOT / "deploy/docker/api.env.example").read_text(encoding="utf-8")

        self.assertIn("OPERATOROS_API_PROXY_IP:-172.30.240.3", api)
        self.assertIn("OPERATOROS_API_TUNNEL_IP:-172.30.241.3", api)
        self.assertIn("OPERATOROS_CADDY_PROXY_IP:-172.30.240.2", caddy)
        self.assertIn("OPERATOROS_CLOUDFLARED_PROXY_IP:-172.30.241.2", cloudflared)
        self.assertIn("TRUSTED_PROXY_ADDRESSES=172.30.240.2,172.30.241.2", api_env)
        self.assertNotIn("/24", api_env)

    def test_synthetic_compose_environment_pins_addresses_used_by_proxy_allowlist(self):
        env = qualification.compose_environment(
            api_image="localhost/operatoros-api:test",
            caddy_image="localhost/operatoros-caddy:test",
            api_env=Path("/private/api.env"),
            data_dir=Path("/private/data"),
            deploy_dir=Path("/private/deploy"),
            caddyfile=Path("/private/Caddyfile"),
            api_port=18090,
            http_port=18088,
        )

        self.assertIn("OPERATOROS_CADDY_PROXY_IP=172.30.240.2\n", env)
        self.assertIn("OPERATOROS_API_PROXY_IP=172.30.240.3\n", env)
        self.assertIn("OPERATOROS_CLOUDFLARED_PROXY_IP=172.30.241.2\n", env)
        self.assertIn("OPERATOROS_API_TUNNEL_IP=172.30.241.3\n", env)

    def test_tunnel_profile_fixture_keeps_event_loop_alive(self):
        with subprocess.Popen(
            ["bun", "-e", qualification.TUNNEL_FIXTURE_COMMAND],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        ) as process:
            try:
                process.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)
            else:
                self.fail(
                    f"tunnel fixture exited early with {process.returncode}: "
                    f"{process.stderr.read()}"
                )

    def test_proxy_network_qualification_checks_exact_direct_peer_addresses(self):
        caddy = {"NetworkSettings": {"Networks": {
            "synthetic_operatoros-net": {"IPAddress": "172.30.240.2"},
        }}}
        cloudflared = {
            "HostConfig": {"PortBindings": None},
            "NetworkSettings": {"Networks": {
                "synthetic_operatoros-tunnel-origin": {"IPAddress": "172.30.241.2"},
            }},
        }
        api = {"NetworkSettings": {"Networks": {
            "synthetic_operatoros-net": {"IPAddress": "172.30.240.3"},
            "synthetic_operatoros-tunnel-origin": {"IPAddress": "172.30.241.3"},
        }}}

        with patch.object(
            qualification,
            "run",
            side_effect=[
                json.dumps([caddy]),
                json.dumps([cloudflared]),
                json.dumps([api]),
                json.dumps([{"Internal": True}]),
            ],
        ):
            qualification.verify_proxy_networks("synthetic-caddy", "synthetic-tunnel", "synthetic-api")

        cloudflared["NetworkSettings"]["Networks"]["synthetic_operatoros-tunnel-origin"]["IPAddress"] = "172.30.241.9"
        with patch.object(
            qualification,
            "run",
            side_effect=[json.dumps([caddy]), json.dumps([cloudflared]), json.dumps([api])],
        ), self.assertRaisesRegex(qualification.QualificationFailure, "tunnel_proxy_address_mismatch") as raised:
            qualification.verify_proxy_networks("synthetic-caddy", "synthetic-tunnel", "synthetic-api")

        self.assertEqual(
            raised.exception.details,
            {
                "network": "synthetic_operatoros-tunnel-origin",
                "expected": {"cloudflared": "172.30.241.2", "api": "172.30.241.3"},
                "observed": {"cloudflared": "172.30.241.9", "api": "172.30.241.3"},
            },
        )

    def test_run_reports_only_a_safe_failure_category(self):
        for message, expected in (
            ("bind: address already in use", "port_conflict"),
            ("dependency container is unhealthy", "container_unhealthy"),
            ("No such object: candidate-container", "resource_not_found"),
            ("SYNTHETIC_CURRENT_SCHEMA_MISMATCH", "synthetic_current_schema_mismatch"),
            ("SQLiteError: unable to open database file", "synthetic_database_open_failed"),
            ("SCHEMA_VERSION_EXPECTATION_MISMATCH", "synthetic_schema_expectation_mismatch"),
            ("error: Cannot find module '@operatoros/db'", "synthetic_db_package_module_resolution_failed"),
            ("error: Could not resolve './packages/db/src/manifest.ts'", "synthetic_manifest_module_resolution_failed"),
            ("SyntaxError: Unexpected token", "synthetic_preparation_script_invalid"),
            ("unclassified synthetic-secret-sentinel", "command_failed"),
        ):
            completed = subprocess.CompletedProcess(
                args=[], returncode=1, stdout=message, stderr=""
            )
            with self.subTest(expected=expected), patch.object(
                qualification.subprocess, "run", return_value=completed
            ), self.assertRaises(qualification.QualificationFailure) as raised:
                qualification.run(["docker", "compose", "up"])
            self.assertEqual(raised.exception.code, expected)
            self.assertNotIn("synthetic-secret-sentinel", str(raised.exception))

    def test_rollback_rejection_categories_are_allowlisted(self):
        for message, expected in (
            ("Production storage preflight rejected", "storage_root_validation_failed"),
            (
                "Could not render the previous release Compose configuration.",
                "previous_compose_render_failed",
            ),
            (
                "Previous release runtime identity is outside the approved rollback contract.",
                "previous_identity_outside_contract",
            ),
            (
                "Previous release identity, mounts, or storage access preflight failed.",
                "previous_identity_mounts_storage_preflight_failed",
            ),
            (
                "Previous release has no verified application image reference.",
                "previous_api_image_reference_missing",
            ),
            (
                "Previous release has no verified Caddy image reference.",
                "previous_caddy_image_reference_missing",
            ),
            (
                "Database schema version is newer than previous release expected schema.",
                "database_newer_than_previous_schema",
            ),
            (
                "Cannot determine expected database schema version for previous release.",
                "previous_schema_undeterminable",
            ),
            (
                "Previous application database validation rejected the schema or fingerprint.",
                "previous_database_validation_rejected",
            ),
            (
                "Concurrent deployment or rollback in progress (lock held).",
                "deployment_lock_held",
            ),
            ("Maintenance lock is active at a synthetic path.", "maintenance_lock_present"),
        ):
            with self.subTest(expected=expected):
                self.assertEqual(qualification.classify_rollback_rejection(message), expected)

    def test_rollback_rejection_without_output_has_a_stable_category(self):
        self.assertEqual(
            qualification.classify_rollback_rejection(" \n\t"),
            "rollback_rejection_no_output",
        )

    def test_unrecognized_rollback_rejection_does_not_return_raw_output(self):
        output = "unrecognized synthetic-secret-sentinel at /private/fixture"
        category = qualification.classify_rollback_rejection(output)

        self.assertEqual(category, "unclassified_rollback_rejection")
        self.assertNotIn("synthetic-secret-sentinel", category)
        self.assertNotIn("/private/fixture", category)

    def test_rollback_rejection_category_matching_is_case_insensitive(self):
        self.assertEqual(
            qualification.classify_rollback_rejection(
                "CONCURRENT DEPLOYMENT OR ROLLBACK IN PROGRESS"
            ),
            "deployment_lock_held",
        )

    def test_container_diagnostics_keep_health_signals_and_drop_log_text(self):
        inspected = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout=json.dumps(
                [{
                    "RestartCount": 2,
                    "State": {
                        "Status": "running",
                        "ExitCode": 0,
                        "OOMKilled": False,
                        "Health": {
                            "Status": "unhealthy",
                            "Log": [
                                {"ExitCode": 1, "Output": "DATABASE_MIGRATION_REQUIRED synthetic-secret-sentinel"},
                                {"ExitCode": 1, "Output": "probe failed"},
                            ],
                        },
                    },
                }]
            ),
            stderr="",
        )
        logs = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout="SqliteError: unable to open database file synthetic-secret-sentinel",
            stderr="",
        )

        with patch.object(qualification.subprocess, "run", side_effect=[inspected, logs]):
            result = qualification.container_diagnostics("synthetic-api")

        self.assertEqual(result["state"], "running")
        self.assertEqual(result["health_status"], "unhealthy")
        self.assertEqual(result["health_exit_codes"], [1, 1])
        self.assertEqual(
            result["startup_signals"],
            ["database_migration_required", "sqlite_open_failed"],
        )
        self.assertNotIn("synthetic-secret-sentinel", json.dumps(result))

    def test_container_diagnostics_collect_logs_while_health_is_starting(self):
        inspected = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout=json.dumps([{"State": {
                "Status": "running",
                "ExitCode": 0,
                "OOMKilled": False,
                "Health": {
                    "Status": "starting",
                    "Log": [{"ExitCode": 1, "Output": "probe still starting"}],
                },
            }}]),
            stderr="",
        )
        logs = subprocess.CompletedProcess(
            args=[], returncode=0, stdout="SqliteError: database is locked", stderr=""
        )

        with patch.object(qualification.subprocess, "run", side_effect=[inspected, logs]) as command:
            result = qualification.container_diagnostics("synthetic-api")

        self.assertEqual(result["health_status"], "starting")
        self.assertEqual(result["startup_signals"], ["sqlite_busy"])
        self.assertEqual(command.call_args_list[1].args[0], ["docker", "logs", "--tail", "100", "synthetic-api"])

    def test_synthetic_database_status_reports_only_integrity_metadata(self):
        schema = "20261027_s54"
        state = {
            "layout": "CANONICAL",
            "schema_head": schema,
            "integrity": "ok",
            "quick_check": "ok",
            "foreign_key_violations": 0,
            "schema_checksum_valid": True,
            "file_size": 1234,
            "users_count": 99,
            "path": "/private/synthetic/operatoros.sqlite",
        }

        with (
            patch.object(qualification.shutil, "which", return_value="/usr/bin/bun"),
            patch.object(qualification, "run", return_value=json.dumps(state)) as command,
        ):
            result = qualification.synthetic_database_status(Path("/private/synthetic"), schema)
            root_result = qualification.synthetic_database_status(
                Path("/private/synthetic"), schema, as_root=True
            )

        self.assertEqual(command.call_args_list[0].args[0][0], "/usr/bin/bun")
        self.assertEqual(
            command.call_args_list[1].args[0][:8],
            [
                "sudo",
                "-n",
                "--",
                "/usr/bin/bun",
                "packages/db/src/dev-db-cli.ts",
                "status",
                "--repo",
                str(qualification.ROOT),
            ],
        )
        self.assertEqual(result["schema_head"], schema)
        self.assertEqual(result["integrity"], "ok")
        self.assertEqual(result["quick_check"], "ok")
        self.assertEqual(result["foreign_key_violations"], 0)
        self.assertEqual(result["file_size_bytes"], 1234)
        self.assertNotIn("path", result)
        self.assertNotIn("users_count", result)
        self.assertEqual(root_result, result)

        state["integrity"] = "not-a-database"
        with (
            patch.object(qualification.shutil, "which", return_value="/usr/bin/bun"),
            patch.object(qualification, "run", return_value=json.dumps(state)),
            self.assertRaisesRegex(qualification.QualificationFailure, "synthetic_database_invalid"),
        ):
            qualification.synthetic_database_status(Path("/private/synthetic"), schema)

    def test_synthetic_database_status_validates_a_historical_upgrade_head(self):
        current = "20261208_s61"
        previous = "20261204_s60"
        state = {
            "layout": "CANONICAL",
            "schema_head": previous,
            "ledger": "valid",
            "integrity": "ok",
            "quick_check": "ok",
            "foreign_key_violations": 0,
            "schema_checksum_valid": False,
            "compatibility": "NEEDS_FORWARD_MIGRATION",
            "file_size": 1234,
        }

        with (
            patch.object(qualification.shutil, "which", return_value="/usr/bin/bun"),
            patch.object(qualification, "run", return_value=json.dumps(state)) as command,
        ):
            result = qualification.synthetic_database_status(
                Path("/private/synthetic"),
                previous,
                as_root=True,
                cli_expected_schema=current,
            )

        args = command.call_args.args[0]
        self.assertEqual(args[args.index("--expected-schema") + 1], current)
        self.assertEqual(result["schema_head"], previous)
        self.assertEqual(result["integrity"], "ok")
        self.assertEqual(result["quick_check"], "ok")
        self.assertEqual(result["foreign_key_violations"], 0)
        self.assertFalse(result["schema_checksum_valid"])
        self.assertEqual(result["file_size_bytes"], 1234)

        for changes in (
            {"schema_head": current},
            {"ledger": "invalid"},
            {"compatibility": "COMPATIBLE"},
            {"integrity": "not-a-database"},
        ):
            with self.subTest(changes=changes), patch.object(
                qualification.shutil, "which", return_value="/usr/bin/bun"
            ), patch.object(
                qualification,
                "run",
                return_value=json.dumps({**state, **changes}),
            ), self.assertRaisesRegex(
                qualification.QualificationFailure, "synthetic_database_invalid"
            ):
                qualification.synthetic_database_status(
                    Path("/private/synthetic"),
                    previous,
                    cli_expected_schema=current,
                )

    def test_synthetic_api_environment_includes_required_backup_key_identifier(self):
        self.assertEqual(
            qualification.synthetic_api_environment("synthetic-auth", "synthetic-backup"),
            "AUTH_COOKIE_SECRET=synthetic-auth\n"
            "BACKUP_ENCRYPTION_KEY=synthetic-backup\n"
            "BACKUP_ENCRYPTION_KEY_ID=synthetic-ci\n"
            "TRUSTED_PROXY_ADDRESSES=172.30.240.2,172.30.241.2\n"
            "ENABLE_DESTRUCTIVE_OPERATIONS=false\n",
        )

    def test_readiness_requires_sqlite_persistence(self):
        for body, expected in (
            ({"ready": True, "persistence": "sqlite"}, True),
            ({"ready": True, "persistence": "not-configured"}, False),
            ({"ready": False, "persistence": "sqlite"}, False),
        ):
            response = MagicMock()
            response.__enter__.return_value = response
            response.status = 200
            response.read.return_value = json.dumps(body).encode()
            with self.subTest(body=body), patch.object(qualification, "urlopen", return_value=response):
                self.assertEqual(qualification.is_sqlite_ready("http://127.0.0.1/ready"), expected)

    def test_route_qualification_accepts_json_success_for_negotiated_legacy_routes(self):
        def response(url, accept=None):
            if url.endswith("/assets/app-12345678.js"):
                return 200, {"Cache-Control": "public, max-age=31536000, immutable"}, b"export {};"
            if url.endswith(("/", "/students", "/attendance")) and accept == "text/html":
                return 200, {"Content-Type": "text/html", "Vary": "Accept"}, (
                    b'<!doctype html><script src="/assets/app-12345678.js"></script>'
                )
            if url.endswith("/openapi/json"):
                return 200, {"Content-Type": "application/json"}, b"{}"
            if url.endswith(("/health", "/ready")):
                return 200, {"Content-Type": "application/json"}, b"{}"
            if url.endswith("/students") and accept in ("application/json", "*/*"):
                return 200, {"Content-Type": "application/json", "Vary": "Accept"}, b'{"students":[]} '
            return 404, {}, b""

        with (
            patch.object(qualification, "response", side_effect=response),
            patch.object(
                qualification,
                "status_code",
                side_effect=lambda url: 200 if url.endswith(("/health", "/ready")) else 404,
            ),
        ):
            qualification.verify_routes(18080)

    def test_rollback_route_qualification_checks_api_readiness_without_bundled_spa(self):
        with patch.object(
            qualification,
            "response",
            return_value=(200, {"Content-Type": "application/json"}, b"{}"),
        ) as response:
            qualification.verify_rollback_routes(18080)
        self.assertEqual(response.call_count, 3)

    def test_rollback_source_uses_dispatched_main_parent_if_main_has_advanced(self):
        source = "a" * 40
        parent = "b" * 40

        def git(args, **_kwargs):
            if args == ["git", "rev-parse", f"{source}^1"]:
                return parent
            raise AssertionError(args)

        with patch.object(qualification, "run", side_effect=git):
            self.assertEqual(qualification.rollback_source_commit(source, "refs/heads/main"), parent)

    def test_rollback_source_uses_merge_base_for_feature_ref(self):
        main = "a" * 40
        branch = "c" * 40

        def git(args, **_kwargs):
            if args == ["git", "rev-parse", "origin/main"]:
                return main
            if args == ["git", "merge-base", branch, main]:
                return main
            raise AssertionError(args)

        with patch.object(qualification, "run", side_effect=git):
            self.assertEqual(qualification.rollback_source_commit(branch, "refs/heads/feature"), main)

    def test_rollback_fixture_uses_candidate_recipe_and_preserves_prior_app_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            candidate_context = root / "candidate"
            rollback_context = root / "rollback"
            candidate_containerfile = candidate_context / "deploy/docker/Containerfile.api"
            rollback_containerfile = rollback_context / "deploy/docker/Containerfile.api"
            candidate_containerfile.parent.mkdir(parents=True)
            rollback_containerfile.parent.mkdir(parents=True)
            candidate_containerfile.write_text(
                "FROM alpine\nRUN apk upgrade\n",
                encoding="utf-8",
            )
            rollback_containerfile.write_text(
                "FROM alpine\nRUN apk add old-package=1\n",
                encoding="utf-8",
            )
            rollback_app_source = rollback_context / "apps/api/src/server.ts"
            rollback_app_source.parent.mkdir(parents=True)
            rollback_app_source.write_text("prior application source\n", encoding="utf-8")

            qualification.prepare_rollback_containerfile(candidate_context, rollback_context)

            self.assertEqual(
                rollback_containerfile.read_text(encoding="utf-8"),
                "FROM alpine\nRUN apk upgrade\n",
            )
            self.assertEqual(
                rollback_app_source.read_text(encoding="utf-8"),
                "prior application source\n",
            )

    def test_rollback_fixture_rejects_symlinked_containerfiles(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            candidate_context = root / "candidate"
            rollback_context = root / "rollback"
            candidate_containerfile = candidate_context / "deploy/docker/Containerfile.api"
            rollback_containerfile = rollback_context / "deploy/docker/Containerfile.api"
            candidate_containerfile.parent.mkdir(parents=True)
            rollback_containerfile.parent.mkdir(parents=True)
            candidate_containerfile.write_text("FROM alpine\n", encoding="utf-8")
            rollback_target = root / "outside-containerfile"
            rollback_target.write_text("DO NOT REPLACE\n", encoding="utf-8")
            rollback_containerfile.symlink_to(rollback_target)

            with self.assertRaisesRegex(
                qualification.QualificationFailure,
                "rollback_containerfile_invalid",
            ):
                qualification.prepare_rollback_containerfile(candidate_context, rollback_context)

            self.assertEqual(rollback_target.read_text(encoding="utf-8"), "DO NOT REPLACE\n")

    def test_synthetic_storage_validation_runs_as_root_for_private_fixture_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data_dir = root / "data"
            deploy_dir = root / "deploy"
            with patch.object(qualification, "run") as run:
                qualification.validate_synthetic_runtime_storage(data_dir, deploy_dir)

        command = run.call_args.args[0]
        self.assertEqual(command[:4], ["sudo", "-n", "bash", "-c"])
        self.assertEqual(command[-2:], [str(data_dir), str(deploy_dir)])
        self.assertEqual(run.call_args.kwargs, {"timeout": 30})

    def test_private_root_cleanup_removes_only_the_runner_owned_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            private_root = runner_temp / "operatoros-docker-rehearsal-recovery-test"
            private_root.mkdir(mode=0o710)
            private_root.chmod(0o710)

            def remove_exact_path(args, **kwargs):
                self.assertEqual(args, ["sudo", "rm", "-rf", "--", str(private_root)])
                qualification.shutil.rmtree(private_root)
                return subprocess.CompletedProcess(args=args, returncode=0, stdout="", stderr="")

            with (
                patch.dict(os.environ, {"RUNNER_TEMP": str(runner_temp)}),
                patch.object(qualification.subprocess, "run", side_effect=remove_exact_path),
            ):
                self.assertTrue(qualification.remove_private_root(private_root))

            self.assertFalse(private_root.exists())

    def test_private_root_cleanup_refuses_modes_broader_than_private_or_traverse_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            private_roots = []
            for mode in (0o740, 0o711, 0o770):
                private_root = runner_temp / f"operatoros-docker-rehearsal-{mode:o}"
                private_root.mkdir(mode=mode)
                private_root.chmod(mode)
                private_roots.append((private_root, mode))

            with (
                patch.dict(os.environ, {"RUNNER_TEMP": str(runner_temp)}),
                patch.object(qualification.subprocess, "run") as command,
            ):
                for private_root, mode in private_roots:
                    with self.subTest(mode=oct(mode)):
                        self.assertFalse(qualification.remove_private_root(private_root))

            command.assert_not_called()

    def test_private_root_cleanup_refuses_a_path_outside_runner_temp(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            runner_temp = root / "runner"
            runner_temp.mkdir()
            outside = root / "operatoros-docker-rehearsal-unowned"
            outside.mkdir()

            with (
                patch.dict(os.environ, {"RUNNER_TEMP": str(runner_temp)}),
                patch.object(qualification.subprocess, "run") as command,
            ):
                self.assertFalse(qualification.remove_private_root(outside))

            command.assert_not_called()

    def test_private_root_cleanup_refuses_a_symlink(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            target = runner_temp / "target"
            target.mkdir()
            private_root = runner_temp / "operatoros-docker-rehearsal-link"
            private_root.symlink_to(target, target_is_directory=True)

            with (
                patch.dict(os.environ, {"RUNNER_TEMP": str(runner_temp)}),
                patch.object(qualification.subprocess, "run") as command,
            ):
                self.assertFalse(qualification.remove_private_root(private_root))

            command.assert_not_called()
            self.assertTrue(target.exists())

    def test_cleanup_report_preserves_failure_and_requires_verified_resources(self):
        report = {"failure_code": "service_not_ready"}

        verified = qualification.record_cleanup_result(
            report,
            {
                "compose_down_exit_code": 1,
                "project_resources_absent": False,
                "owned_images_absent": None,
                "private_root_removed": False,
            },
        )

        self.assertFalse(verified)
        self.assertEqual(report["failure_code"], "service_not_ready")
        self.assertEqual(report["cleanup_failure_code"], "cleanup_unverified")
        self.assertEqual(report["cleanup_details"]["project_resources_absent"], False)

    def test_cleanup_report_passes_only_when_resources_are_proven_absent(self):
        report = {}

        verified = qualification.record_cleanup_result(
            report,
            {
                "compose_down_exit_code": 0,
                "project_resources_absent": True,
                "owned_images_absent": True,
                "private_root_removed": True,
            },
        )

        self.assertTrue(verified)
        self.assertTrue(report["cleanup_verified"])
        self.assertNotIn("cleanup_failure_code", report)

    def test_cleanup_report_requires_canonical_rollback_project_absent_when_owned(self):
        report = {}

        verified = qualification.record_cleanup_result(
            report,
            {
                "compose_down_exit_code": 0,
                "project_resources_absent": True,
                "canonical_rollback_project_resources_absent": False,
                "owned_images_absent": True,
                "private_root_removed": True,
            },
        )

        self.assertFalse(verified)
        self.assertFalse(report["cleanup_verified"])

    def test_canonical_rollback_failure_report_records_safe_substage_and_exception_type(self):
        report = {}

        qualification.record_qualification_failure(
            report,
            "canonical_rollback_runtime_rehearsal",
            OSError("synthetic private path must not be included"),
            {
                "substage": "interruption_state_verification",
                "interruption_marker_observed": True,
                "interruption_pointer_updated": True,
                "interruption_process_returncode": -15,
                "interruption_rollback_rejection_category": "not_applicable",
                "incompatible_rollback_rejection_category": "database_newer_than_previous_schema",
            },
        )

        self.assertEqual(report["failure_stage"], "canonical_rollback_runtime_rehearsal")
        self.assertEqual(report["failure_code"], "qualification_error")
        self.assertEqual(report["failure_exception_type"], "OSError")
        self.assertEqual(report["failure_substage"], "interruption_state_verification")
        self.assertEqual(
            report["interruption_state"],
            {
                "interruption_marker_observed": True,
                "interruption_pointer_updated": True,
                "interruption_process_returncode": -15,
                "interruption_rollback_rejection_category": "not_applicable",
                "incompatible_rollback_rejection_category": "database_newer_than_previous_schema",
            },
        )
        self.assertNotIn("synthetic private path", json.dumps(report))

    def test_canonical_rollback_failure_report_preserves_specific_failure_code(self):
        report = {}

        qualification.record_qualification_failure(
            report,
            "canonical_rollback_runtime_rehearsal",
            qualification.QualificationFailure("canonical_rollback_recovery_failed"),
            {"substage": "canonical_rollback_recovery"},
        )

        self.assertEqual(report["failure_code"], "canonical_rollback_recovery_failed")
        self.assertEqual(report["failure_exception_type"], "QualificationFailure")
        self.assertEqual(report["failure_substage"], "canonical_rollback_recovery")

    def test_canonical_rollback_worker_reports_only_safe_failure_details(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            root = runner_temp / "operatoros-docker-rehearsal-test"
            root.mkdir(mode=0o700)
            data_dir = root / "data"
            deploy_dir = root / "deploy"
            api_env = root / "api.env"
            build_dir = root / "build"
            build_dir.mkdir()
            candidate_context = build_dir / "candidate-source"
            rollback_context = build_dir / "rollback-source"
            for path in (data_dir, deploy_dir, candidate_context, rollback_context):
                path.mkdir(parents=True)
            api_env.write_text("synthetic\n", encoding="utf-8")
            request = {
                "runner_temp": str(runner_temp),
                "private_root": str(root),
                "data_dir": str(data_dir),
                "deploy_dir": str(deploy_dir),
                "api_env": str(api_env),
                "source": "a" * 40,
                "rollback_source": "b" * 40,
                "expected_schema": "20261208_s61",
                "rollback_schema": "20261208_s61",
                "api_image": "localhost/operatoros-api:candidate",
                "rollback_image": "localhost/operatoros-api:rollback",
                "caddy_image": "localhost/operatoros-caddy:candidate",
                "candidate_context": str(candidate_context),
                "rollback_context": str(rollback_context),
            }
            with patch.object(
                qualification,
                "qualify_canonical_rollback",
                side_effect=PermissionError("synthetic private path must not be included"),
            ):
                result = qualification.canonical_rollback_worker(json.dumps(request))

        self.assertEqual(result["status"], "FAIL")
        self.assertEqual(result["failure_code"], "qualification_error")
        self.assertEqual(result["runtime_state"]["failure_exception_type"], "PermissionError")
        self.assertNotIn("synthetic private path", json.dumps(result))

    def test_canonical_rollback_worker_rejects_paths_outside_its_private_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            root = runner_temp / "operatoros-docker-rehearsal-test"
            root.mkdir(mode=0o700)
            data_dir = root / "data"
            deploy_dir = root / "deploy"
            api_env = root / "api.env"
            build_dir = root / "build"
            build_dir.mkdir()
            candidate_context = build_dir / "candidate-source"
            rollback_context = Path(temporary) / "outside" / "rollback"
            for path in (data_dir, deploy_dir, candidate_context):
                path.mkdir(parents=True)
            rollback_context.mkdir(parents=True)
            api_env.write_text("synthetic\n", encoding="utf-8")
            request = {
                "runner_temp": str(runner_temp),
                "private_root": str(root),
                "data_dir": str(data_dir),
                "deploy_dir": str(deploy_dir),
                "api_env": str(api_env),
                "source": "a" * 40,
                "rollback_source": "b" * 40,
                "expected_schema": "20261208_s61",
                "rollback_schema": "20261208_s61",
                "api_image": "localhost/operatoros-api:candidate",
                "rollback_image": "localhost/operatoros-api:rollback",
                "caddy_image": "localhost/operatoros-caddy:candidate",
                "candidate_context": str(candidate_context),
                "rollback_context": str(rollback_context),
            }

            with patch.object(qualification, "qualify_canonical_rollback") as worker:
                result = qualification.canonical_rollback_worker(json.dumps(request))

        self.assertEqual(result["status"], "FAIL")
        self.assertEqual(result["failure_code"], "canonical_rollback_worker_path_invalid")
        worker.assert_not_called()

    def test_canonical_rollback_runner_uses_isolated_root_worker_and_merges_state(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            runtime_state = {}
            response = {
                "status": "PASS",
                "result": {"status": "PASS", "rollback_seconds": 2.5},
                "runtime_state": {
                    "owned": True,
                    "compose_env": str(root / "rollback.env"),
                    "compose_file": str(root / "docker-compose.yml"),
                    "substage": "complete",
                },
            }
            completed = subprocess.CompletedProcess(
                args=[], returncode=0, stdout=json.dumps(response), stderr=""
            )
            with (
                patch.object(qualification.shutil, "which", return_value="/opt/bun/bin/bun"),
                patch.dict(os.environ, {"DOCKER_CONFIG": str(root / "docker-config")}),
                patch.object(qualification.subprocess, "run", return_value=completed) as run,
            ):
                result = qualification.qualify_canonical_rollback_as_root(
                    private_root=root,
                    data_dir=root / "data",
                    deploy_dir=root / "deploy",
                    api_env=root / "api.env",
                    source="a" * 40,
                    rollback_source="b" * 40,
                    expected_schema="20261208_s61",
                    rollback_schema="20261208_s61",
                    api_image="localhost/operatoros-api:candidate",
                    rollback_image="localhost/operatoros-api:rollback",
                    caddy_image="localhost/operatoros-caddy:candidate",
                    candidate_context=root / "candidate",
                    rollback_context=root / "rollback",
                    runtime_state=runtime_state,
                )

        command = run.call_args.args[0]
        self.assertEqual(command[0:3], ["sudo", "-n", "--"])
        self.assertIn("-i", command)
        self.assertIn("--canonical-rollback-worker", command)
        self.assertEqual(result, response["result"])
        self.assertEqual(runtime_state, response["runtime_state"])

    def test_rejects_existing_image_references_before_building(self):
        completed = subprocess.CompletedProcess(
            args=[], returncode=0, stdout="sha256:" + "a" * 64, stderr=""
        )
        with patch.object(qualification.subprocess, "run", return_value=completed), self.assertRaisesRegex(
            qualification.QualificationFailure,
            "image_reference_already_exists",
        ):
            qualification.assert_image_references_available(["localhost/operatoros-api:candidate"])

    def test_refuses_a_symlink_candidate_output_root(self):
        with tempfile.TemporaryDirectory() as temporary:
            runner_temp = Path(temporary)
            output = runner_temp / "candidate"
            output.symlink_to(runner_temp / "target", target_is_directory=True)

            with (
                patch.dict(
                    os.environ,
                    {
                        "GITHUB_ACTIONS": "true",
                        "RUNNER_ENVIRONMENT": "github-hosted",
                        "RUNNER_TEMP": str(runner_temp),
                    },
                ),
                self.assertRaisesRegex(
                    qualification.QualificationFailure,
                    "candidate_output_root_invalid",
                ),
            ):
                qualification.ensure_ci_root(output)

            self.assertFalse((runner_temp / "target").exists())

    def test_candidate_bundle_excludes_synthetic_secrets_and_database_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "output"
            output.mkdir()
            (output / "api.env").write_text(
                "AUTH_COOKIE_SECRET=synthetic-secret-sentinel\n", encoding="utf-8"
            )
            (output / "compose.env").write_text(
                "BACKUP_ENCRYPTION_KEY=synthetic-key-sentinel\n", encoding="utf-8"
            )
            data = output / "data"
            data.mkdir()
            (data / "operatoros.sqlite").write_text("synthetic-db-sentinel", encoding="utf-8")
            (output / "docker-images.tar").write_bytes(b"synthetic image archive")

            archive_path = qualification.create_bundle(
                output,
                source="a" * 40,
                rollback_source="b" * 40,
                api_image="localhost/operatoros-api:candidate",
                api_config_digest="sha256:" + "c" * 64,
                caddy_image="localhost/operatoros-caddy:candidate",
                caddy_config_digest="sha256:" + "d" * 64,
                runtime={
                    "bun": "1.5.0",
                    "bunBinarySha256": "e" * 64,
                    "sqlite": "3.54.1",
                    "sqliteSourceId": "synthetic-source-id",
                    "fts5": True,
                    "findingStatus": "RESOLVED_BY_FIXED_VERSION",
                },
            )

            with tarfile.open(archive_path, "r:") as archive:
                members = archive.getnames()
                manifest_bytes = archive.extractfile(
                    "operatoros-docker-candidate/manifest.json"
                ).read()
                contents = b"".join(
                    archive.extractfile(member).read()
                    for member in archive.getmembers()
                    if member.isfile()
                )

            manifest = json.loads(manifest_bytes)
            self.assertEqual(manifest["api_image"]["config_digest"], "sha256:" + "c" * 64)
            self.assertEqual(manifest["caddy_image"]["config_digest"], "sha256:" + "d" * 64)
            self.assertIn("operatoros-docker-candidate/deploy/docker/api.env.example", members)
            self.assertFalse(any("/client/" in member for member in members))
            self.assertNotIn(b"OPERATOROS_WEB_ROOT", contents)
            for member in members:
                self.assertFalse(member.endswith(("/api.env", "/compose.env", "/operatoros.sqlite")))
            for sentinel in (
                b"synthetic-secret-sentinel",
                b"synthetic-key-sentinel",
                b"synthetic-db-sentinel",
            ):
                self.assertNotIn(sentinel, contents)


if __name__ == "__main__":
    unittest.main()
