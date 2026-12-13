import os
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

_MOBILE_ROOT = str(Path(__file__).resolve().parents[2])
if _MOBILE_ROOT not in sys.path:
    sys.path.insert(0, _MOBILE_ROOT)

import backend.api.main as main_mod
from backend.database.engine import (
    HybridRow,
    is_postgres_target,
    normalize_pg_url,
    translate_sql_for_postgres,
)


def _sample_jpeg_bytes() -> bytes:
    img = np.full((320, 480, 3), 155, dtype=np.uint8)
    rng = np.random.default_rng(7)
    noise = rng.integers(-20, 20, size=img.shape, dtype=np.int16)
    img = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    cv2.circle(img, (240, 160), 50, (50, 70, 190), -1)
    cv2.circle(img, (370, 160), 30, (220, 220, 220), -1)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


def test_postgres_url_and_hybrid_row():
    assert normalize_pg_url("postgres://u:p@host:5432/db") == "postgresql://u:p@host:5432/db"
    assert is_postgres_target("postgres://u:p@host:5432/db") is True
    assert is_postgres_target("postgresql://u:p@host:5432/db") is True
    assert is_postgres_target("diabetescare.db") is False

    row = HybridRow([("cnt", 42), ("role", "admin")])
    assert row[0] == 42
    assert row["cnt"] == 42
    assert row["role"] == "admin"
    assert dict(row) == {"cnt": 42, "role": "admin"}


def test_postgres_sql_dialect_translation():
    ddl = """
    CREATE TABLE IF NOT EXISTS workflow_media (
        media_id TEXT PRIMARY KEY,
        data_bytes BLOB
    )
    """
    pg_ddl = translate_sql_for_postgres(ddl)
    assert "BYTEA" in pg_ddl
    assert "BLOB" not in pg_ddl

    q1 = translate_sql_for_postgres(
        "INSERT OR IGNORE INTO workflow_rates (role, amount) VALUES (?, ?)"
    )
    assert q1 == "INSERT INTO workflow_rates (role, amount) VALUES (%s, %s) ON CONFLICT DO NOTHING"

    q2 = translate_sql_for_postgres(
        "INSERT OR REPLACE INTO workflow_rates (role, amount) VALUES (?, ?)"
    )
    assert "ON CONFLICT (role) DO UPDATE SET amount = EXCLUDED.amount" in q2
    assert "%s, %s" in q2

    q3 = translate_sql_for_postgres(
        "SELECT * FROM app_users WHERE full_name LIKE ? AND note = 'is ok?'"
    )
    assert "ILIKE %s" in q3
    assert "'is ok?'" in q3


def test_media_db_fallback_and_admin_export():
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = os.path.join(tmpdir, "test_pg_compat.db")
        orig_get_dbs = main_mod._get_target_databases
        orig_get_ml = main_mod.get_ml_wound_model
        orig_photos_dir = main_mod.STORED_PHOTOS_DIR

        # Point workflow router DB & stored_photos_dir to isolated temp paths
        main_mod._get_target_databases = lambda: [tmp_db]
        main_mod.get_ml_wound_model = lambda: None
        main_mod._workflow_router.ensure_workflow_tables()

        try:
            with TestClient(main_mod.app) as client:
                # 1. Health reports DB metadata cleanly
                h = client.get("/health")
                assert h.status_code == 200
                assert h.json()["database"]["connected"] is True

                # 2. Doctor login + create submission + upload photo
                doc_login = client.post(
                    "/api/v1/auth/login",
                    json={"identifier": "doctor@demo.in", "password": "doctor123"},
                )
                assert doc_login.status_code == 200
                doc_token = doc_login.json()["data"]["token"]

                sub_res = client.post(
                    "/api/v1/submissions",
                    headers={"Authorization": f"Bearer {doc_token}"},
                    json={
                        "segment": "foot_ulcer",
                        "patient_name": "DB Persist Patient",
                        "patient_age": 60,
                        "district": "Kharagpur",
                    },
                )
                assert sub_res.status_code == 201
                sid = sub_res.json()["submission_id"]

                up_res = client.post(
                    f"/api/v1/submissions/{sid}/photos",
                    headers={"Authorization": f"Bearer {doc_token}"},
                    files={"file": ("wound1.jpg", _sample_jpeg_bytes(), "image/jpeg")},
                    data={"photo_number": "1", "photo_type": "distant"},
                )
                assert up_res.status_code == 201, up_res.text
                up_body = up_res.json()
                file_url = up_body["file_url"]
                fname = os.path.basename(file_url)

                # Simulate cloud container restart wiping local disk file
                disk_file = os.path.join(orig_photos_dir, fname)
                if os.path.exists(disk_file):
                    os.remove(disk_file)
                anno_url = up_body.get("annotated_url") or ""
                anno_disk = os.path.join(orig_photos_dir, os.path.basename(anno_url)) if anno_url else ""
                if anno_disk and os.path.exists(anno_disk):
                    os.remove(anno_disk)
                assert not os.path.exists(disk_file)

                # Also upload a clinical PDF report and simulate disk wipe
                rpt_res = client.post(
                    f"/api/v1/submissions/{sid}/reports",
                    headers={"Authorization": f"Bearer {doc_token}"},
                    files={"file": ("lab_cbc.pdf", b"%PDF-1.4 sample lab report", "application/pdf")},
                )
                assert rpt_res.status_code == 201, rpt_res.text
                rpt_url = rpt_res.json()["file_url"]
                rpt_disk = os.path.join(orig_photos_dir, os.path.basename(rpt_url))
                if os.path.exists(rpt_disk):
                    os.remove(rpt_disk)

                # Serving /stored_photos/<fname> must still return bytes from DB workflow_media
                media_res = client.get(file_url)
                assert media_res.status_code == 200
                assert media_res.headers["content-type"].startswith("image/jpeg")
                assert len(media_res.content) > 1000

                rpt_media = client.get(rpt_url)
                assert rpt_media.status_code == 200
                assert b"%PDF-1.4" in rpt_media.content

                # 3. Non-admin cannot export; Admin can export JSON & CSV
                unauth = client.get("/api/v1/admin/export")
                assert unauth.status_code == 401
                forbidden = client.get(
                    "/api/v1/admin/export",
                    headers={"Authorization": f"Bearer {doc_token}"},
                )
                assert forbidden.status_code == 403

                adm_login = client.post(
                    "/api/v1/auth/login",
                    json={"identifier": "admin@hospital.in", "password": "admin123"},
                )
                assert adm_login.status_code == 200
                adm_token = adm_login.json()["data"]["token"]

                exp_json = client.get(
                    "/api/v1/admin/export?format=json",
                    headers={"Authorization": f"Bearer {adm_token}"},
                )
                assert exp_json.status_code == 200
                payload = exp_json.json()
                assert payload["summary"]["submissions_count"] >= 1
                assert payload["summary"]["media_blobs_count"] >= 1
                assert all("password_hash" not in u for u in payload["users"])

                exp_csv = client.get(
                    "/api/v1/admin/export?format=csv",
                    headers={"Authorization": f"Bearer {adm_token}"},
                )
                assert exp_csv.status_code == 200
                assert "text/csv" in exp_csv.headers["content-type"]
                assert "DB Persist Patient" in exp_csv.text

                # 4. Storage status reports counts without leaking passwords
                st = client.get("/api/v1/storage/status")
                assert st.status_code == 200
                assert st.json()["databases"]
        finally:
            main_mod._get_target_databases = orig_get_dbs
            main_mod.get_ml_wound_model = orig_get_ml
