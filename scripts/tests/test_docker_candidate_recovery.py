import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "docker_candidate_recovery", ROOT / "scripts/docker-candidate-recovery.py"
)
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class DockerCandidateRecoveryTests(unittest.TestCase):
    def test_recovery_provenance_shim_accepts_only_the_exact_synthetic_candidate(self):
        with tempfile.TemporaryDirectory(prefix="operatoros-recovery-provenance-") as temporary:
            root = Path(temporary)
            archive = root / "candidate.tar"
            archive.write_bytes(b"synthetic recovery candidate")
            workspace = root / "workspace"
            workspace.mkdir(mode=0o700)
            source = "a" * 40
            environment = recovery.install_synthetic_recovery_provenance(archive, source, workspace)

            with patch.dict(recovery.os.environ, environment):
                evidence = recovery.release.verify_attestation(archive, source)
                self.assertEqual(evidence["source_commit"], source)
                with self.assertRaisesRegex(ValueError, "GitHub provenance verification failed"):
                    recovery.release.verify_attestation(archive, "b" * 40)

            self.assertTrue((root / "candidate.tar.attestation.jsonl").is_file())
            self.assertTrue((root / "candidate.tar.trusted-root.jsonl").is_file())

    def test_recovery_command_error_reports_only_bounded_canonical_error_lines(self):
        stderr = (
            "debug output containing no useful detail\n"
            "Error: first recover error\n"
            + "Error: "
            + "x" * 700
        )

        detail = recovery.recovery_command_error(stderr)

        self.assertEqual(detail, ("Error: " + "x" * 700)[:500])
        self.assertIsNone(recovery.recovery_command_error("unclassified failure details"))

    def test_inventory_fixture_records_preexisting_identity_and_post_migration_transaction(self):
        with tempfile.TemporaryDirectory(prefix="operatoros-recovery-fixture-") as temporary:
            data_dir = Path(temporary) / "data"
            data_dir.mkdir()
            schema = recovery.qualification.make_synthetic_database(data_dir)
            database = data_dir / "operatoros.sqlite"
            with patch.object(recovery, "inventory_history", return_value={"schema": schema}) as inventory_history:
                result = recovery.seed_inventory_history(database)

            self.assertEqual(result, {"schema": schema})
            inventory_history.assert_called_once_with(database)
            with sqlite3.connect(f"file:{database}?mode=ro", uri=True) as connection:
                assets = connection.execute(
                    "SELECT id,asset_code,school_unit_id FROM inventory_assets "
                    "WHERE id LIKE 'ast_gate_recovery_%' ORDER BY id"
                ).fetchall()
                sequence = connection.execute(
                    "SELECT prefix,category,last_sequence FROM inventory_prefix_sequences "
                    "WHERE prefix='SD' AND category='IT'"
                ).fetchall()
                audits = connection.execute(
                    "SELECT event_id,entity_reference,operation,metadata FROM operations_audit_events "
                    "WHERE event_id LIKE 'audit-gatea-recovery-%' ORDER BY event_id"
                ).fetchall()

            self.assertEqual(assets, [
                ("ast_gate_recovery_0042", "SD-IT-0042", 991001),
                ("ast_gate_recovery_0043", "SD-IT-0043", 991001),
            ])
            self.assertEqual(sequence, [("SD", "IT", 43)])
            self.assertEqual([row[:3] for row in audits], [
                ("audit-gatea-recovery-after", "ast_gate_recovery_0043", "CREATE_ASSET"),
                ("audit-gatea-recovery-before", "ast_gate_recovery_0042", "CREATE_ASSET"),
            ])
            self.assertEqual(json.loads(audits[0][3]), {"asset_code": "SD-IT-0043"})

    def test_docker_snapshot_captures_sorted_unrelated_resource_identity(self):
        outputs = ["b\na\n", "network-z\nnetwork-a\n", "volume-b\nvolume-a\n", "repo:b sha256:b\nrepo:a sha256:a\n"]
        with patch.object(recovery.qualification, "run", side_effect=outputs) as command:
            snapshot = recovery.docker_snapshot()

        self.assertEqual(snapshot, {
            "containers": ["a", "b"],
            "networks": ["network-a", "network-z"],
            "volumes": ["volume-a", "volume-b"],
            "images": ["repo:a sha256:a", "repo:b sha256:b"],
        })
        self.assertEqual(command.call_count, 4)


if __name__ == "__main__":
    unittest.main()
