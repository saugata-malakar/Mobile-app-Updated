import os
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

_MOBILE_ROOT = str(Path(__file__).resolve().parents[2])
if _MOBILE_ROOT not in sys.path:
    sys.path.insert(0, _MOBILE_ROOT)

import backend.api.main as main_mod


def _make_sample_wound_jpeg() -> bytes:
    """Create a realistic textured non-blank BGR image with a circular 'coin' and 'wound'."""
    img = np.full((480, 640, 3), 160, dtype=np.uint8)
    rng = np.random.default_rng(42)
    noise = rng.integers(-25, 25, size=img.shape, dtype=np.int16)
    img = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    cv2.circle(img, (320, 240), 75, (60, 60, 200), -1)
    cv2.circle(img, (310, 230), 30, (40, 120, 180), -1)
    cv2.circle(img, (480, 240), 42, (220, 220, 220), -1)
    cv2.circle(img, (480, 240), 42, (40, 40, 40), 3)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = os.path.join(tmpdir, "test_workflow.db")
        orig_get_dbs = main_mod._get_target_databases
        orig_get_ml = main_mod.get_ml_wound_model

        main_mod._get_target_databases = lambda: [tmp_db]
        main_mod.get_ml_wound_model = lambda: None
        main_mod._workflow_router.ensure_workflow_tables()

        try:
            with TestClient(main_mod.app) as c:
                yield c
        finally:
            main_mod._get_target_databases = orig_get_dbs
            main_mod.get_ml_wound_model = orig_get_ml


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_seeded_demo_accounts_and_multi_identifier_login(client):
    for ident in ("doctor@demo.in", "9831000001", "doctor", "DOC_IITKGP_01"):
        r = client.post("/api/v1/auth/login", json={"identifier": ident, "password": "doctor123"})
        assert r.status_code == 200, f"Failed for {ident}: {r.text}"
        data = r.json()["data"]
        assert data["role"] == "doctor"
        assert data["token"]

    bad = client.post("/api/v1/auth/login", json={"identifier": "doctor@demo.in", "password": "wrong"})
    assert bad.status_code == 401

    for ident, pw, expected_role in (
        ("asha@demo.in", "asha123", "field_worker"),
        ("ICDS_WB_0010", "icds123", "field_worker"),
        ("cho001", "cho123", "field_worker"),
        ("9831000004", "mod123", "moderator"),
        ("admin@hospital.in", "admin123", "admin"),
        ("patient@demo.in", "patient123", "patient"),
    ):
        r = client.post("/api/v1/auth/login", json={"identifier": ident, "password": pw})
        assert r.status_code == 200, r.text
        assert r.json()["data"]["role"] == expected_role


def test_register_all_roles_requires_admin_verification(client):
    reg_doc = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Dr. Amit Sen",
            "role": "doctor",
            "email": "amit.sen@kgp.edu",
            "phone": "9000000001",
            "username": "dramit",
            "specialization": "Podiatry",
            "password": "pass1234",
        },
    )
    assert reg_doc.status_code == 201, reg_doc.text
    doc_data = reg_doc.json()["data"]
    assert doc_data["pending_approval"] is True
    assert doc_data["user"]["status"] == "pending"
    assert "token" not in doc_data

    # Pending account cannot login yet
    pending_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "dramit", "password": "pass1234"},
    )
    assert pending_login.status_code == 403
    assert "pending" in pending_login.json()["detail"].lower()

    dup = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Dup", "role": "doctor", "email": "amit.sen@kgp.edu", "password": "pass1234"},
    )
    assert dup.status_code == 400

    created_ids = [doc_data["user_id"]]

    # Register Moderator first and verify it immediately appears in /api/v1/auth/moderators
    reg_mod = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Mod Suman", "role": "moderator", "username": "modsuman", "district": "Jhargram", "password": "pass1234"},
    )
    assert reg_mod.status_code == 201, reg_mod.text
    mod_suman_id = reg_mod.json()["data"]["user_id"]
    created_ids.append(mod_suman_id)

    pub_mods = client.get("/api/v1/auth/moderators").json()["moderators"]
    assert any(m["user_id"] == mod_suman_id and m["full_name"] == "Mod Suman" for m in pub_mods)

    # Register Field Worker assigned under Mod Suman + another assigned under MOD_MMCH_01 + other roles
    for payload in (
        {"full_name": "Kalyani Devi", "role": "field_worker", "worker_type": "CHO", "phone": "9000000002", "district": "Jhargram", "assigned_moderator_id": mod_suman_id, "password": "pass1234"},
        {"full_name": "Admin Raj", "role": "admin", "email": "raj@admin.in", "password": "pass1234"},
        {"full_name": "Patient Rita", "role": "patient", "phone": "9000000009", "password": "pass1234"},
        {"full_name": "Sita Rani", "role": "field_worker", "worker_type": "ASHA", "phone": "9000000010", "district": "Bankura", "assigned_moderator_id": "MOD_MMCH_01", "password": "pass1234"},
        {"full_name": "Reject Test", "role": "doctor", "email": "rejectme@kgp.edu", "password": "pass1234"},
    ):
        r = client.post("/api/v1/auth/register", json=payload)
        assert r.status_code == 201, r.text
        assert r.json()["data"]["pending_approval"] is True
        created_ids.append(r.json()["data"]["user_id"])

    # Admin verifies pending accounts
    adm_tok = client.post(
        "/api/v1/auth/login",
        json={"identifier": "admin@hospital.in", "password": "admin123"},
    ).json()["data"]["token"]

    pending_list = client.get("/api/v1/admin/users?status=pending", headers=_auth(adm_tok))
    assert pending_list.status_code == 200
    assert len(pending_list.json()["users"]) >= 7

    # Approve doctor, moderator, field workers, admin, patient; reject rejectme@kgp.edu
    for uid in created_ids[:6]:
        app_res = client.post(f"/api/v1/admin/users/{uid}/approve", headers=_auth(adm_tok))
        assert app_res.status_code == 200
        assert app_res.json()["user"]["status"] == "active"

    rej_res = client.post(f"/api/v1/admin/users/{created_ids[6]}/reject", headers=_auth(adm_tok))
    assert rej_res.status_code == 200
    assert rej_res.json()["user"]["status"] == "rejected"

    # Approved doctor & patient can now login and Admin can access all role queues
    doc_login = client.post("/api/v1/auth/login", json={"identifier": "dramit", "password": "pass1234"})
    assert doc_login.status_code == 200, doc_login.text
    doc_tok = doc_login.json()["data"]["token"]
    me = client.get("/api/v1/auth/me", headers=_auth(doc_tok))
    assert me.status_code == 200
    assert me.json()["data"]["email"] == "amit.sen@kgp.edu"

    pat_login = client.post("/api/v1/auth/login", json={"identifier": "9000000009", "password": "pass1234"})
    assert pat_login.status_code == 200, pat_login.text

    # Admin bypasses role checks across all portals
    assert client.get("/api/v1/doctor/queue", headers=_auth(adm_tok)).status_code == 200
    assert client.get("/api/v1/moderator/queue", headers=_auth(adm_tok)).status_code == 200

    # Rejected account cannot login
    rej_login = client.post("/api/v1/auth/login", json={"identifier": "rejectme@kgp.edu", "password": "pass1234"})
    assert rej_login.status_code == 403


def test_doctor_direct_workflow_and_payments(client):
    doc_tok = client.post(
        "/api/v1/auth/login",
        json={"identifier": "dramit", "password": "pass1234"},
    ).json()["data"]["token"]

    sub = client.post(
        "/api/v1/submissions",
        json={
            "patient_name": "Gopal Maity",
            "patient_age": 59,
            "patient_weight_kg": 70.0,
            "bp_systolic": 138,
            "bp_diastolic": 88,
            "blood_sugar": 205.0,
            "comorbidities": ["Type 2 Diabetes", "Hypertension"],
            "district": "Paschim Medinipur",
        },
        headers=_auth(doc_tok),
    )
    assert sub.status_code == 201, sub.text
    sid = sub.json()["submission_id"]

    jpg = _make_sample_wound_jpeg()
    for n, ptype in ((1, "distant"), (2, "medium"), (3, "close")):
        up = client.post(
            f"/api/v1/submissions/{sid}/photos",
            data={"photo_number": str(n), "photo_type": ptype},
            files={"file": (f"p{n}.jpg", jpg, "image/jpeg")},
            headers=_auth(doc_tok),
        )
        assert up.status_code == 201, up.text
        assert up.json()["quality_passed"] is True

    rpt = client.post(
        f"/api/v1/submissions/{sid}/reports",
        files={"file": ("cbc.pdf", b"%PDF-1.4 dummy", "application/pdf")},
        headers=_auth(doc_tok),
    )
    assert rpt.status_code == 201

    note = client.post(
        f"/api/v1/submissions/{sid}/clinical-note",
        json={
            "diagnosis": "Wagner Grade 2 plantar ulcer",
            "severity": "Moderate",
            "treatment_needed": "Debridement + offloading",
            "medication": "Amoxicillin-Clavulanate 625mg BID",
        },
        headers=_auth(doc_tok),
    )
    assert note.status_code == 200

    done = client.post(f"/api/v1/submissions/{sid}/submit", headers=_auth(doc_tok))
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["status"] == "accepted"
    assert body["ai_quality_passed"] is True
    amounts = {p["role"]: p["amount"] for p in body["payments"]}
    assert amounts["doctor"] == 80.0
    assert amounts["doctor_helper"] == 20.0
    pays = body["payments"]
    assert all(p["status"] == "pending_credit" for p in pays)

    # Admin must manually credit before Practitioner sees it as credited
    pay = client.get("/api/v1/payments/my", headers=_auth(doc_tok)).json()
    assert pay["total_pending_credit"] == 80.0
    assert pay["total_credited"] == 0.0
    assert pay["total_earned"] == 0.0

    adm_tok = client.post("/api/v1/auth/login", json={"identifier": "raj@admin.in", "password": "pass1234"}).json()["data"]["token"]
    doc_pay_id = next(p["payment_id"] for p in pays if p["role"] == "doctor")
    cred_res = client.post(f"/api/v1/admin/payments/{doc_pay_id}/credit", headers=_auth(adm_tok))
    assert cred_res.status_code == 200
    assert cred_res.json()["payment"]["status"] == "credited"

    pay_after = client.get("/api/v1/payments/my", headers=_auth(doc_tok)).json()
    assert pay_after["total_credited"] == 80.0
    assert pay_after["total_earned"] == 80.0


def test_asha_moderator_doctor_and_admin_workflow(client):
    asha_tok = client.post("/api/v1/auth/login", json={"identifier": "9000000002", "password": "pass1234"}).json()["data"]["token"]
    mod_tok = client.post("/api/v1/auth/login", json={"identifier": "modsuman", "password": "pass1234"}).json()["data"]["token"]
    doc_tok = client.post("/api/v1/auth/login", json={"identifier": "doctor@demo.in", "password": "doctor123"}).json()["data"]["token"]
    adm_tok = client.post("/api/v1/auth/login", json={"identifier": "raj@admin.in", "password": "pass1234"}).json()["data"]["token"]

    sub = client.post(
        "/api/v1/submissions",
        json={
            "patient_name": "Lakshmi Murmu",
            "patient_age": 64,
            "patient_weight_kg": 58.0,
            "bp_systolic": 146,
            "bp_diastolic": 92,
            "blood_sugar": 250.0,
            "comorbidities": ["Type 2 Diabetes"],
        },
        headers=_auth(asha_tok),
    ).json()
    sid = sub["submission_id"]

    jpg = _make_sample_wound_jpeg()
    for n in (1, 2, 3):
        r = client.post(
            f"/api/v1/submissions/{sid}/photos",
            data={"photo_number": str(n)},
            files={"file": (f"asha_{n}.jpg", jpg, "image/jpeg")},
            headers=_auth(asha_tok),
        )
        assert r.status_code == 201

    forb = client.post(
        f"/api/v1/submissions/{sid}/clinical-note",
        json={"diagnosis": "Nope"},
        headers=_auth(asha_tok),
    )
    assert forb.status_code == 403

    submitted = client.post(f"/api/v1/submissions/{sid}/submit", headers=_auth(asha_tok))
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "ai_reviewed"

    # Mod Suman sees Kalyani Devi under /moderator/field-workers (and NOT Sita Rani who is under MOD_MMCH_01)
    my_workers = client.get("/api/v1/moderator/field-workers", headers=_auth(mod_tok)).json()["field_workers"]
    assert any(w["full_name"] == "Kalyani Devi" and w["pending_moderator_count"] >= 1 for w in my_workers)
    assert all(w["full_name"] != "Sita Rani" for w in my_workers)

    # Sita Rani (under MOD_MMCH_01) submits a case -> Mod Suman must NOT see or approve it
    sita_tok = client.post("/api/v1/auth/login", json={"identifier": "9000000010", "password": "pass1234"}).json()["data"]["token"]
    sita_sub = client.post(
        "/api/v1/submissions",
        json={"patient_name": "Bimal Mondal", "patient_age": 55, "blood_sugar": 190.0},
        headers=_auth(sita_tok),
    ).json()["submission_id"]
    for n in (1, 2, 3):
        client.post(f"/api/v1/submissions/{sita_sub}/photos", data={"photo_number": str(n)}, files={"file": (f"sita_{n}.jpg", jpg, "image/jpeg")}, headers=_auth(sita_tok))
    client.post(f"/api/v1/submissions/{sita_sub}/submit", headers=_auth(sita_tok))

    mq = client.get("/api/v1/moderator/queue", headers=_auth(mod_tok))
    assert mq.status_code == 200
    assert any(x["submission_id"] == sid for x in mq.json()["queue"])
    assert all(x["submission_id"] != sita_sub for x in mq.json()["queue"])

    forbidden_other = client.post(f"/api/v1/moderator/{sita_sub}/approve", json={"note": "Try"}, headers=_auth(mod_tok))
    assert forbidden_other.status_code == 403

    ma = client.post(
        f"/api/v1/moderator/{sid}/approve",
        json={"note": "Coin visible, sharp focus"},
        headers=_auth(mod_tok),
    )
    assert ma.status_code == 200
    assert ma.json()["status"] == "moderator_approved"

    # Moderator can cancel/revert accidental approval back to pending review
    rev = client.post(
        f"/api/v1/moderator/{sid}/revert",
        json={"reason": "Accepted by mistake, re-checking coin"},
        headers=_auth(mod_tok),
    )
    assert rev.status_code == 200
    assert rev.json()["status"] == "ai_reviewed"

    # Re-approve cleanly
    ma2 = client.post(
        f"/api/v1/moderator/{sid}/approve",
        json={"note": "Verified on second check"},
        headers=_auth(mod_tok),
    )
    assert ma2.status_code == 200
    assert ma2.json()["status"] == "moderator_approved"

    dq = client.get("/api/v1/doctor/queue", headers=_auth(doc_tok))
    assert dq.status_code == 200
    assert any(x["submission_id"] == sid for x in dq.json()["queue"])

    dv = client.post(
        f"/api/v1/doctor/{sid}/validate",
        json={
            "diagnosis": "Superficial neuropathic ulcer",
            "severity": "Mild",
            "treatment_needed": "Saline wash + offloading",
            "medication": "Metformin 500mg",
        },
        headers=_auth(doc_tok),
    )
    assert dv.status_code == 200
    assert dv.json()["status"] == "accepted"

    assert client.get("/api/v1/payments/my", headers=_auth(asha_tok)).json()["total_pending_credit"] == 50.0
    assert client.get("/api/v1/payments/my", headers=_auth(mod_tok)).json()["total_pending_credit"] == 20.0
    assert client.get("/api/v1/payments/my", headers=_auth(doc_tok)).json()["total_pending_credit"] == 30.0

    # Admin manually credits ASHA payout
    all_pays = client.get("/api/v1/admin/payments", headers=_auth(adm_tok)).json()["payments"]
    asha_pay = next(p for p in all_pays if p["submission_id"] == sid and p["role"] == "field_worker")
    cred_asha = client.post(f"/api/v1/admin/payments/{asha_pay['payment_id']}/credit", headers=_auth(adm_tok))
    assert cred_asha.status_code == 200
    assert cred_asha.json()["payment"]["status"] == "credited"
    assert client.get("/api/v1/payments/my", headers=_auth(asha_tok)).json()["total_credited"] == 50.0

    stats = client.get("/api/v1/admin/stats", headers=_auth(adm_tok)).json()
    assert stats["accepted_count"] == 2
    assert stats["total_payouts"] == 200.0

    users = client.get("/api/v1/admin/users", headers=_auth(adm_tok)).json()["users"]
    assert len(users) >= 10

    subs = client.get("/api/v1/admin/submissions", headers=_auth(adm_tok)).json()["submissions"]
    assert len(subs) == 3
    assert all(s["photo_count"] == 3 for s in subs)

    pays = client.get("/api/v1/admin/payments", headers=_auth(adm_tok)).json()["payments"]
    assert len(pays) == 5

    # Test admin user patch, rates, and payment mark-paid
    patch = client.patch(
        "/api/v1/admin/users/MOD_MMCH_01",
        json={"district": "Kolkata"},
        headers=_auth(adm_tok),
    )
    assert patch.status_code == 200
    assert patch.json()["user"]["district"] == "Kolkata"

    rates = client.get("/api/v1/admin/rates", headers=_auth(adm_tok))
    assert rates.status_code == 200
    assert rates.json()["rates"]["doctor_direct"] == 80.0

    mark = client.post(f"/api/v1/admin/payments/{pays[0]['payment_id']}/mark-paid", headers=_auth(adm_tok))
    assert mark.status_code == 200
    assert mark.json()["payment"]["status"] == "paid"


def test_segments_six_photo_anemia_jaundice_and_edit_workflows(client):
    doc_tok = client.post("/api/v1/auth/login", json={"identifier": "doctor@demo.in", "password": "doctor123"}).json()["data"]["token"]
    asha_tok = client.post("/api/v1/auth/login", json={"identifier": "asha@demo.in", "password": "asha123"}).json()["data"]["token"]
    mod_tok = client.post("/api/v1/auth/login", json={"identifier": "moderator@demo.in", "password": "mod123"}).json()["data"]["token"]

    jpg = _make_sample_wound_jpeg()

    # 1. Anemia requires 6 photos (3 Eye + 3 Hand): fail with 3, pass with 6
    anemia_sub = client.post(
        "/api/v1/submissions",
        json={"segment": "anemia", "patient_name": "Anemia Patient", "patient_age": 42, "blood_sugar": 135.0},
        headers=_auth(asha_tok),
    ).json()
    aid = anemia_sub["submission_id"]
    assert anemia_sub["segment"] == "anemia"

    for n in (1, 2, 3):
        r = client.post(f"/api/v1/submissions/{aid}/photos", data={"photo_number": str(n)}, files={"file": (f"eye_{n}.jpg", jpg, "image/jpeg")}, headers=_auth(asha_tok))
        assert r.status_code == 201

    premature = client.post(f"/api/v1/submissions/{aid}/submit", headers=_auth(asha_tok)).json()
    assert premature["status"] == "rejected"

    for n in (4, 5, 6):
        r = client.post(f"/api/v1/submissions/{aid}/photos", data={"photo_number": str(n)}, files={"file": (f"hand_{n}.jpg", jpg, "image/jpeg")}, headers=_auth(asha_tok))
        assert r.status_code == 201

    submitted = client.post(f"/api/v1/submissions/{aid}/submit", headers=_auth(asha_tok)).json()
    assert submitted["status"] == "ai_reviewed"
    assert submitted["photo_count"] == 6

    # 2. Field worker cannot edit submitted record without Moderator approval
    blocked_edit = client.put(
        f"/api/v1/submissions/{aid}",
        json={"blood_sugar": 160.0},
        headers=_auth(asha_tok),
    )
    assert blocked_edit.status_code == 403

    req = client.post(
        f"/api/v1/submissions/{aid}/request-edit",
        json={"reason": "Update blood sugar & switch to Jaundice"},
        headers=_auth(asha_tok),
    )
    assert req.status_code == 200
    assert req.json()["edit_request_status"] == "pending"

    mod_reqs = client.get("/api/v1/moderator/edit-requests", headers=_auth(mod_tok)).json()["requests"]
    assert any(x["submission_id"] == aid for x in mod_reqs)

    app_edit = client.post(
        f"/api/v1/moderator/{aid}/edit-approve",
        json={"note": "Unlocked for correction"},
        headers=_auth(mod_tok),
    )
    assert app_edit.status_code == 200
    assert app_edit.json()["edit_request_status"] == "approved"

    # Now field worker can edit and re-submit cleanly
    edited = client.put(
        f"/api/v1/submissions/{aid}",
        json={"segment": "jaundice", "blood_sugar": 165.0},
        headers=_auth(asha_tok),
    )
    assert edited.status_code == 200
    assert edited.json()["segment"] == "jaundice"
    assert edited.json()["blood_sugar"] == 165.0

    resub = client.post(f"/api/v1/submissions/{aid}/submit", headers=_auth(asha_tok)).json()
    assert resub["status"] == "ai_reviewed"
    assert resub["edit_request_status"] == "completed"

    # 3. Doctor direct submission + direct post-submission edit without approval needed
    doc_sub = client.post(
        "/api/v1/submissions",
        json={"segment": "retinopathy", "patient_name": "Eye Checkup", "patient_age": 60, "blood_sugar": 210.0},
        headers=_auth(doc_tok),
    ).json()
    did = doc_sub["submission_id"]
    for n in (1, 2, 3):
        client.post(f"/api/v1/submissions/{did}/photos", data={"photo_number": str(n)}, files={"file": (f"ret_{n}.jpg", jpg, "image/jpeg")}, headers=_auth(doc_tok))
    client.post(f"/api/v1/submissions/{did}/clinical-note", json={"diagnosis": "Mild NPDR", "severity": "Mild"}, headers=_auth(doc_tok))
    doc_done = client.post(f"/api/v1/submissions/{did}/submit", headers=_auth(doc_tok)).json()
    assert doc_done["status"] == "accepted"

    doc_edited = client.put(
        f"/api/v1/submissions/{did}",
        json={"segment": "skin", "diagnosis": "Updated diagnosis by doctor", "blood_sugar": 195.0},
        headers=_auth(doc_tok),
    )
    assert doc_edited.status_code == 200
    assert doc_edited.json()["segment"] == "skin"
    assert doc_edited.json()["diagnosis"] == "Updated diagnosis by doctor"
