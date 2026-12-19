"""
DiabetesCare AI v4.0 — Unified 4-Role Workflow Router (SQLite-backed).

Supports:
  - 4 roles: doctor, field_worker (ASHA/ICDS/CHO), moderator, admin
  - Multi-identifier auth: email, phone, username, worker_id + password
  - Guided 3-photo submission + CV quality/segmentation + optional medical reports
  - Doctor direct workflow (₹80 doctor + ₹20 helper = ₹100)
  - Field-worker workflow (AI check -> Moderator ₹20 -> Doctor validate ₹30 + Collector ₹50 = ₹100)
  - Admin management, overrides, payout ledger, and rate configuration
"""

import base64
import csv
import hashlib
import hmac
import io
import json
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional

import cv2
import numpy as np
from fastapi import APIRouter, Body, Header, HTTPException, Query, Request, status
from fastapi.responses import Response
from pydantic import BaseModel

from cv.preprocessing.calibrant_detection import detect_calibrant_sticker
from cv.preprocessing.quality import assess_image_quality
from cv.segmentation.wound_segmentation import segment_and_measure_wound

try:
    from ..database.engine import (
        connect_target,
        get_table_columns,
        is_postgres_target,
    )
except ImportError:  # pragma: no cover
    from backend.database.engine import (
        connect_target,
        get_table_columns,
        is_postgres_target,
    )


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _utc_now_iso() -> str:
    return _utc_now().isoformat()

SECRET_KEY = os.getenv("SECRET_KEY", "diabetescare-dev-secret-change-in-prod")

ALLOWED_ROLES = {"doctor", "field_worker", "moderator", "admin", "patient"}
ALLOWED_WORKER_TYPES = {"ASHA", "ICDS", "CHO"}
ALLOWED_SEGMENTS = {"skin", "foot_ulcer", "retinopathy", "anemia", "jaundice"}
SIX_PHOTO_SEGMENTS = {"anemia", "jaundice"}
PHOTO_TYPE_BY_NUM = {1: "distant", 2: "medium", 3: "close"}
PHOTO_TYPE_BY_NUM_6 = {
    1: "eye_distant",
    2: "eye_closer",
    3: "eye_closeup",
    4: "hand_distant",
    5: "hand_closer",
    6: "hand_closeup",
}


def _normalize_segment(raw: Optional[str]) -> str:
    s = str(raw or "foot_ulcer").strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "ratinopathy": "retinopathy",
        "jundice": "jaundice",
        "footulcer": "foot_ulcer",
        "diabetic_foot": "foot_ulcer",
        "dfu": "foot_ulcer",
    }
    s = aliases.get(s, s)
    if s not in ALLOWED_SEGMENTS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid segment '{raw}'. Choose from skin, foot_ulcer, retinopathy, anemia, jaundice.",
        )
    return s

DEFAULT_RATES = {
    "doctor_direct": 80.0,
    "doctor_helper": 20.0,
    "field_worker": 50.0,
    "moderator": 20.0,
    "doctor_validation": 30.0,
}


# ── Password & JWT Helpers ────────────────────────────────────────────────────

def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    if stored_hash.startswith("pbkdf2_sha256$"):
        parts = stored_hash.split("$", 2)
        if len(parts) != 3:
            return False
        _, salt, expected_hex = parts
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
        return hmac.compare_digest(dk.hex(), expected_hex)
    return hmac.compare_digest(password, stored_hash)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def _create_jwt(user: dict, expires_hours: int = 24) -> str:
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    exp = int((datetime.utcnow() + timedelta(hours=expires_hours)).timestamp())
    payload_dict = {
        "sub": user["user_id"],
        "user_id": user["user_id"],
        "role": user["role"],
        "worker_type": user.get("worker_type"),
        "email": user.get("email"),
        "phone": user.get("phone"),
        "worker_id": user.get("worker_id"),
        "name": user.get("full_name"),
        "exp": exp,
    }
    payload = _b64url_encode(json.dumps(payload_dict).encode("utf-8"))
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = _b64url_encode(hmac.new(SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def _decode_jwt(token: str) -> Optional[dict]:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        signing_input = f"{parts[0]}.{parts[1]}".encode("ascii")
        expected_sig = _b64url_encode(
            hmac.new(SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
        )
        if not hmac.compare_digest(parts[2], expected_sig):
            return None
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
        if payload.get("exp") and datetime.utcnow().timestamp() > float(payload["exp"]):
            return None
        return payload
    except Exception:
        return None


def _clean_str(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    s = str(val).strip()
    return s if s else None


# ── Request Models ────────────────────────────────────────────────────────────

class WorkflowRegisterPayload(BaseModel):
    full_name: str
    role: str = "field_worker"
    email: Optional[str] = None
    phone: Optional[str] = None
    username: Optional[str] = None
    worker_id: Optional[str] = None
    worker_type: Optional[str] = None
    district: Optional[str] = None
    hub_name: Optional[str] = None
    specialization: Optional[str] = None
    assigned_moderator_id: Optional[str] = None
    password: str


class WorkflowLoginPayload(BaseModel):
    identifier: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    username: Optional[str] = None
    worker_id: Optional[str] = None
    password: str
    role: Optional[str] = None


class CreateSubmissionPayload(BaseModel):
    segment: Optional[str] = "foot_ulcer"
    patient_id: Optional[str] = None
    patient_name: Optional[str] = None
    patient_age: Optional[int] = None
    patient_weight_kg: Optional[float] = None
    bp_systolic: Optional[int] = None
    bp_diastolic: Optional[int] = None
    patient_bp_systolic: Optional[int] = None
    patient_bp_diastolic: Optional[int] = None
    blood_sugar: Optional[float] = None
    patient_blood_sugar: Optional[float] = None
    comorbidities: Optional[Any] = None
    patient_comorbidities: Optional[Any] = None
    district: Optional[str] = None
    is_followup: bool = False
    original_submission_id: Optional[str] = None
    submitted_by_user_id: Optional[str] = None
    submitted_by_name: Optional[str] = None
    submitter_role: Optional[str] = None
    worker_type: Optional[str] = None


class UpdateSubmissionPayload(BaseModel):
    segment: Optional[str] = None
    patient_name: Optional[str] = None
    patient_age: Optional[int] = None
    patient_weight_kg: Optional[float] = None
    bp_systolic: Optional[int] = None
    bp_diastolic: Optional[int] = None
    patient_bp_systolic: Optional[int] = None
    patient_bp_diastolic: Optional[int] = None
    blood_sugar: Optional[float] = None
    patient_blood_sugar: Optional[float] = None
    comorbidities: Optional[Any] = None
    patient_comorbidities: Optional[Any] = None
    district: Optional[str] = None
    diagnosis: Optional[str] = None
    severity: Optional[str] = None
    treatment_needed: Optional[str] = None
    medication: Optional[str] = None


class RequestEditPayload(BaseModel):
    reason: str


class ModeratorEditDecisionPayload(BaseModel):
    note: Optional[str] = None
    reason: Optional[str] = None


class ClinicalNotePayload(BaseModel):
    diagnosis: str
    severity: Optional[str] = None
    treatment_needed: Optional[str] = None
    medication: Optional[str] = None


class SubmitBodyPayload(BaseModel):
    diagnosis: Optional[str] = None
    severity: Optional[str] = None
    treatment_needed: Optional[str] = None
    medication: Optional[str] = None


class ModeratorApprovePayload(BaseModel):
    note: Optional[str] = None


class ModeratorRejectPayload(BaseModel):
    reason: str


class ModeratorRevertPayload(BaseModel):
    reason: Optional[str] = None


class AdminManualPaymentPayload(BaseModel):
    user_id: str
    role: Optional[str] = None
    amount: float
    submission_id: Optional[str] = None
    description: Optional[str] = None
    status: str = "credited"


class AdminUserPatchPayload(BaseModel):
    status: Optional[str] = None
    role: Optional[str] = None
    district: Optional[str] = None
    hub_name: Optional[str] = None
    worker_type: Optional[str] = None
    assigned_moderator_id: Optional[str] = None


class AdminOverridePayload(BaseModel):
    status: str  # accepted | rejected
    reason: Optional[str] = None


# ── Router Factory ────────────────────────────────────────────────────────────

def create_workflow_router(
    get_target_databases: Callable[[], List[str]],
    stored_photos_dir: str,
    patients_db: Dict[str, dict],
    alerts_db: List[dict],
    audit_logs_db: List[dict],
    get_ml_wound_model: Callable[[], Any],
) -> APIRouter:
    router = APIRouter()

    def _primary_db() -> str:
        dbs = get_target_databases()
        return dbs[0]

    def _connect(db_path: str) -> Any:
        return connect_target(db_path)

    def _execute_all(fn: Callable[[Any], Any]) -> Any:
        result = None
        for idx, db_path in enumerate(get_target_databases()):
            conn = _connect(db_path)
            try:
                res = fn(conn)
                conn.commit()
                if idx == 0:
                    result = res
            except Exception:
                try:
                    conn.rollback()
                except Exception:
                    pass
                raise
            finally:
                conn.close()
        return result

    def _save_media_blob(
        filename: str,
        submission_id: str,
        content_type: str,
        data_bytes: bytes,
    ) -> None:
        if not filename or not data_bytes:
            return
        now_iso = _utc_now_iso()
        media_id = f"MED_{uuid.uuid4().hex[:10].upper()}"

        def _store(conn: Any):
            conn.execute(
                """
                INSERT OR REPLACE INTO workflow_media (
                    media_id, filename, submission_id, content_type, data_bytes, size_bytes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (media_id, filename, submission_id, content_type, data_bytes, len(data_bytes), now_iso),
            )

        _execute_all(_store)

    def get_media_blob(filename: str) -> Optional[Dict[str, Any]]:
        if not filename:
            return None
        conn = _connect(_primary_db())
        try:
            row = conn.execute(
                "SELECT filename, content_type, data_bytes, size_bytes FROM workflow_media WHERE filename = ? LIMIT 1",
                (filename,),
            ).fetchone()
            if not row or row["data_bytes"] is None:
                return None
            return {
                "filename": row["filename"],
                "content_type": row["content_type"] or "application/octet-stream",
                "data_bytes": bytes(row["data_bytes"]),
                "size_bytes": int(row["size_bytes"] or 0),
            }
        finally:
            conn.close()

    def ensure_workflow_tables() -> None:
        def _init_conn(conn: sqlite3.Connection):
            c = conn.cursor()
            c.execute("""
                CREATE TABLE IF NOT EXISTS app_users (
                    user_id TEXT PRIMARY KEY,
                    email TEXT,
                    phone TEXT,
                    username TEXT,
                    worker_id TEXT,
                    password_hash TEXT,
                    full_name TEXT,
                    role TEXT,
                    worker_type TEXT,
                    district TEXT,
                    hub_name TEXT,
                    specialization TEXT,
                    assigned_moderator_id TEXT,
                    assigned_moderator_name TEXT,
                    status TEXT DEFAULT 'active',
                    created_at TEXT
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_submissions (
                    submission_id TEXT PRIMARY KEY,
                    patient_id TEXT,
                    submitted_by_user_id TEXT,
                    submitted_by_name TEXT,
                    submitter_role TEXT,
                    worker_type TEXT,
                    assigned_moderator_id TEXT,
                    assigned_moderator_name TEXT,
                    segment TEXT DEFAULT 'foot_ulcer',
                    edit_request_status TEXT,
                    edit_request_reason TEXT,
                    edit_requested_at TEXT,
                    edit_reviewed_by TEXT,
                    edit_reviewed_at TEXT,
                    last_edited_at TEXT,
                    last_edited_by TEXT,
                    status TEXT,
                    is_followup INTEGER DEFAULT 0,
                    original_submission_id TEXT,
                    patient_name TEXT,
                    patient_age INTEGER,
                    patient_weight_kg REAL,
                    bp_systolic INTEGER,
                    bp_diastolic INTEGER,
                    blood_sugar REAL,
                    comorbidities_json TEXT,
                    district TEXT,
                    ai_quality_passed INTEGER,
                    ai_quality_score REAL,
                    ai_rejection_reason TEXT,
                    ai_wagner_grade INTEGER,
                    ai_area_cm2 REAL,
                    moderator_id TEXT,
                    moderator_name TEXT,
                    moderator_decision TEXT,
                    moderator_note TEXT,
                    moderator_reviewed_at TEXT,
                    doctor_id TEXT,
                    doctor_name TEXT,
                    diagnosis TEXT,
                    severity TEXT,
                    treatment_needed TEXT,
                    medication TEXT,
                    doctor_completed_at TEXT,
                    created_at TEXT,
                    updated_at TEXT
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_photos (
                    photo_id TEXT PRIMARY KEY,
                    submission_id TEXT,
                    photo_number INTEGER,
                    photo_type TEXT,
                    file_url TEXT,
                    annotated_url TEXT,
                    quality_passed INTEGER,
                    blur_score REAL,
                    brightness_mean REAL,
                    coin_detected INTEGER,
                    created_at TEXT
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_reports (
                    report_id TEXT PRIMARY KEY,
                    submission_id TEXT,
                    file_name TEXT,
                    file_url TEXT,
                    file_type TEXT,
                    created_at TEXT
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_payments (
                    payment_id TEXT PRIMARY KEY,
                    submission_id TEXT,
                    user_id TEXT,
                    user_name TEXT,
                    role TEXT,
                    amount REAL,
                    description TEXT,
                    status TEXT DEFAULT 'credited',
                    created_at TEXT,
                    paid_at TEXT
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_rates (
                    role TEXT PRIMARY KEY,
                    amount REAL
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS workflow_media (
                    media_id TEXT PRIMARY KEY,
                    filename TEXT UNIQUE,
                    submission_id TEXT,
                    content_type TEXT,
                    data_bytes BLOB,
                    size_bytes INTEGER,
                    created_at TEXT
                )
            """)

            # Safe migrations for pre-existing DBs (PostgreSQL & SQLite)
            user_cols = get_table_columns(conn, "app_users")
            for col in ("assigned_moderator_id", "assigned_moderator_name", "hub_name"):
                if col not in user_cols:
                    c.execute(f"ALTER TABLE app_users ADD COLUMN {col} TEXT")

            sub_cols = get_table_columns(conn, "workflow_submissions")
            for col, col_def in (
                ("assigned_moderator_id", "TEXT"),
                ("assigned_moderator_name", "TEXT"),
                ("segment", "TEXT DEFAULT 'foot_ulcer'"),
                ("edit_request_status", "TEXT"),
                ("edit_request_reason", "TEXT"),
                ("edit_requested_at", "TEXT"),
                ("edit_reviewed_by", "TEXT"),
                ("edit_reviewed_at", "TEXT"),
                ("last_edited_at", "TEXT"),
                ("last_edited_by", "TEXT"),
            ):
                if col not in sub_cols:
                    c.execute(f"ALTER TABLE workflow_submissions ADD COLUMN {col} {col_def}")

            # Seed default rates
            for r_key, r_amt in DEFAULT_RATES.items():
                c.execute(
                    "INSERT OR IGNORE INTO workflow_rates (role, amount) VALUES (?, ?)",
                    (r_key, r_amt),
                )

            seed_demo = os.getenv("SEED_DEMO_DATA", "true").strip().lower() not in ("0", "false", "no")
            # Seed demo users if empty
            c.execute("SELECT COUNT(*) FROM app_users")
            if seed_demo and c.fetchone()[0] == 0:
                now_iso = datetime.utcnow().isoformat()
                demo_users = [
                    (
                        "DOC_IITKGP_01", "doctor@demo.in", "9831000001", "doctor",
                        "DOC_IITKGP_01", _hash_password("doctor123"),
                        "Dr. Clinical Specialist", "doctor", None, "Paschim Medinipur",
                        "Endocrinology & Diabetic Foot Care", "active", now_iso,
                    ),
                    (
                        "ASHA_WB_0042", "asha@demo.in", "9831000002", "asha001",
                        "ASHA_WB_0042", _hash_password("asha123"),
                        "Shanta Roy", "field_worker", "ASHA", "Paschim Medinipur",
                        None, "active", now_iso,
                    ),
                    (
                        "ICDS_WB_0010", "icds@demo.in", "9831000003", "icds001",
                        "ICDS_WB_0010", _hash_password("icds123"),
                        "Ananya Das", "field_worker", "ICDS", "Jhargram",
                        None, "active", now_iso,
                    ),
                    (
                        "CHO_WB_0015", "cho@demo.in", "9831000006", "cho001",
                        "CHO_WB_0015", _hash_password("cho123"),
                        "Subhamita Pal", "field_worker", "CHO", "Purba Medinipur",
                        None, "active", now_iso,
                    ),
                    (
                        "MOD_MMCH_01", "moderator@demo.in", "9831000004", "mod001",
                        "MOD_MMCH_01", _hash_password("mod123"),
                        "Priya Banerjee", "moderator", None, "Paschim Medinipur",
                        None, "active", now_iso,
                    ),
                    (
                        "ADMIN_MMCH_01", "admin@hospital.in", "9831000005", "admin",
                        "ADMIN_MMCH_01", _hash_password("admin123"),
                        "Hospital System Admin", "admin", None, "Kharagpur",
                        None, "active", now_iso,
                    ),
                    (
                        "PAT_KGP_01", "patient@demo.in", "9831000007", "patient",
                        "PAT_KGP_01", _hash_password("patient123"),
                        "Ramesh Chandra Sen", "patient", None, "Paschim Medinipur",
                        None, "active", now_iso,
                    ),
                ]
                c.executemany(
                    """
                    INSERT OR IGNORE INTO app_users (
                        user_id, email, phone, username, worker_id, password_hash,
                        full_name, role, worker_type, district, specialization, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    demo_users,
                )

            if not seed_demo:
                # Strict production mode: ensure at least one Admin account exists so Admin Control is never locked out
                c.execute("SELECT COUNT(*) FROM app_users WHERE role = 'admin'")
                if c.fetchone()[0] == 0:
                    admin_pw = os.getenv("ADMIN_PASSWORD", "admin123")
                    c.execute(
                        """
                        INSERT OR IGNORE INTO app_users (
                            user_id, email, phone, username, worker_id, password_hash,
                            full_name, role, worker_type, district, specialization, status, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            "ADMIN_MMCH_01", "admin@hospital.in", "9831000005", "admin",
                            "ADMIN_MMCH_01", _hash_password(admin_pw),
                            "Hospital System Admin", "admin", None, "Kharagpur",
                            None, "active", _utc_now_iso(),
                        ),
                    )
            else:
                # Ensure demo patient exists & demo field workers link to MOD_MMCH_01 on existing DBs
                c.execute(
                    """
                    UPDATE app_users
                    SET assigned_moderator_id = 'MOD_MMCH_01',
                        assigned_moderator_name = 'Priya Banerjee'
                    WHERE user_id IN ('ASHA_WB_0042', 'ICDS_WB_0010', 'CHO_WB_0015')
                      AND (assigned_moderator_id IS NULL OR assigned_moderator_id = '')
                    """
                )
                c.execute("SELECT COUNT(*) FROM app_users WHERE user_id = 'PAT_KGP_01'")
                if c.fetchone()[0] == 0:
                    c.execute(
                        """
                        INSERT OR IGNORE INTO app_users (
                            user_id, email, phone, username, worker_id, password_hash,
                            full_name, role, worker_type, district, specialization, status, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            "PAT_KGP_01", "patient@demo.in", "9831000007", "patient",
                            "PAT_KGP_01", _hash_password("patient123"),
                            "Ramesh Chandra Sen", "patient", None, "Paschim Medinipur",
                            None, "active", _utc_now_iso(),
                        ),
                    )

        _execute_all(_init_conn)

    ensure_workflow_tables()

    # ── Query & Helper Utilities ──────────────────────────────────────────────

    def _serialize_user(row: sqlite3.Row) -> dict:
        keys = set(row.keys())
        return {
            "user_id": row["user_id"],
            "email": row["email"],
            "phone": row["phone"],
            "username": row["username"],
            "worker_id": row["worker_id"],
            "full_name": row["full_name"],
            "name": row["full_name"],
            "role": row["role"],
            "worker_type": row["worker_type"],
            "district": row["district"],
            "hub_name": (row["hub_name"] if "hub_name" in keys else None) or "Midnapore Apex Hub",
            "specialization": row["specialization"],
            "assigned_moderator_id": row["assigned_moderator_id"] if "assigned_moderator_id" in keys else None,
            "assigned_moderator_name": row["assigned_moderator_name"] if "assigned_moderator_name" in keys else None,
            "status": row["status"],
            "created_at": row["created_at"],
        }

    def _get_user_from_header(authorization: Optional[str]) -> Optional[dict]:
        if not authorization or not authorization.startswith("Bearer "):
            return None
        token = authorization.split(" ", 1)[1].strip()
        claims = _decode_jwt(token)
        if not claims:
            return None
        uid = claims.get("user_id") or claims.get("sub")
        if not uid:
            return None
        conn = _connect(_primary_db())
        try:
            row = conn.execute("SELECT * FROM app_users WHERE user_id = ?", (uid,)).fetchone()
            return _serialize_user(row) if row else None
        finally:
            conn.close()

    def _require_user(authorization: Optional[str], allowed_roles: Optional[set] = None) -> dict:
        user = _get_user_from_header(authorization)
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
        if user.get("status") != "active":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Account is {user.get('status') or 'inactive'}. Contact administrator.",
            )
        if allowed_roles and user["role"] != "admin" and user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Restricted to roles: {', '.join(sorted(allowed_roles))}",
            )
        return user

    def _get_rates(conn: sqlite3.Connection) -> Dict[str, float]:
        rates = dict(DEFAULT_RATES)
        for row in conn.execute("SELECT role, amount FROM workflow_rates").fetchall():
            rates[row["role"]] = float(row["amount"])
        return rates

    def _record_payment(
        submission_id: str,
        user_id: str,
        user_name: str,
        role: str,
        amount: float,
        description: str,
        payment_status: str = "pending_credit",
    ) -> dict:
        now_iso = datetime.utcnow().isoformat()
        payment_id = f"PAY_{uuid.uuid4().hex[:10].upper()}"

        def _insert(conn: sqlite3.Connection):
            existing = conn.execute(
                "SELECT * FROM workflow_payments WHERE submission_id = ? AND user_id = ? AND role = ?",
                (submission_id, user_id, role),
            ).fetchone()
            if existing:
                return dict(existing)
            conn.execute(
                """
                INSERT INTO workflow_payments (
                    payment_id, submission_id, user_id, user_name, role,
                    amount, description, status, created_at, paid_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                """,
                (payment_id, submission_id, user_id, user_name, role, amount, description, payment_status, now_iso),
            )
            return {
                "payment_id": payment_id,
                "submission_id": submission_id,
                "user_id": user_id,
                "user_name": user_name,
                "role": role,
                "amount": amount,
                "description": description,
                "status": payment_status,
                "created_at": now_iso,
                "paid_at": None,
            }

        return _execute_all(_insert)

    def _fetch_submission_full(submission_id: str) -> Optional[dict]:
        conn = _connect(_primary_db())
        try:
            sub = conn.execute(
                "SELECT * FROM workflow_submissions WHERE submission_id = ?",
                (submission_id,),
            ).fetchone()
            if not sub:
                return None
            photos = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM workflow_photos WHERE submission_id = ? ORDER BY photo_number ASC",
                    (submission_id,),
                ).fetchall()
            ]
            reports = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM workflow_reports WHERE submission_id = ? ORDER BY created_at ASC",
                    (submission_id,),
                ).fetchall()
            ]
            payments = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM workflow_payments WHERE submission_id = ? ORDER BY created_at ASC",
                    (submission_id,),
                ).fetchall()
            ]
            d = dict(sub)
            try:
                d["comorbidities"] = json.loads(d["comorbidities_json"]) if d.get("comorbidities_json") else []
            except Exception:
                d["comorbidities"] = []
            d["is_followup"] = bool(d.get("is_followup"))
            d["ai_quality_passed"] = None if d.get("ai_quality_passed") is None else bool(d["ai_quality_passed"])
            d["photos"] = photos
            d["photo_count"] = len(photos)
            d["reports"] = reports
            d["payments"] = payments
            return d
        finally:
            conn.close()

    def _sync_to_clinical_hub(sub: dict, photos: List[dict]) -> None:
        """Reflect accepted submission in _PATIENTS_DB, _ALERTS_DB, and core SQLite tables."""
        pid = sub["patient_id"]
        wagner = sub.get("ai_wagner_grade") or 1
        area = sub.get("ai_area_cm2") or 2.5
        primary_photo = photos[-1]["file_url"].lstrip("/") if photos else None
        now_iso = datetime.utcnow().isoformat()

        patients_db[pid] = {
            "patient_id": pid,
            "id": pid,
            "full_name": sub.get("patient_name") or f"Patient {pid}",
            "name": sub.get("patient_name") or f"Patient {pid}",
            "age": sub.get("patient_age") or 55,
            "gender": "Unknown",
            "phone": "+91 98000 00000",
            "district": sub.get("district") or "Paschim Medinipur",
            "bp_systolic": sub.get("bp_systolic"),
            "bp_diastolic": sub.get("bp_diastolic"),
            "blood_sugar": sub.get("blood_sugar"),
            "wagner_grade": wagner,
            "urgency": "HIGH" if wagner >= 2 else "MEDIUM",
            "latest_wound_area_cm2": area,
            "registered_by": sub.get("submitted_by_user_id"),
            "last_visit": datetime.utcnow().strftime("%Y-%m-%d"),
            "doctor_diagnosis": sub.get("diagnosis"),
            "photo_file": primary_photo,
            "status": "Under Active Review" if wagner >= 2 else "Healing Well",
            "wound_site": "Plantar Foot",
        }

        alerts_db.insert(0, {
            "id": f"ALT_{uuid.uuid4().hex[:6].upper()}",
            "alert_id": f"ALT_{uuid.uuid4().hex[:6].upper()}",
            "patient_id": pid,
            "patient_name": sub.get("patient_name") or pid,
            "severity": "HIGH" if wagner >= 2 else "MEDIUM",
            "alert_level": "red" if wagner >= 2 else "yellow",
            "message": f"Workflow Accepted ({sub.get('submitter_role')}): {sub.get('diagnosis') or 'Clinical assessment completed'}",
            "wound_site_label": "Plantar Foot",
            "timestamp": now_iso,
            "resolved": False,
            "escalated_to": sub.get("doctor_id") or "DOC_IITKGP_01",
        })

        audit_logs_db.insert(0, {
            "log_id": f"AUD_{uuid.uuid4().hex[:6].upper()}",
            "timestamp": now_iso,
            "action": "WORKFLOW_SUBMISSION_ACCEPTED",
            "actor_id": sub.get("doctor_id") or sub.get("submitted_by_user_id"),
            "patient_id": pid,
            "purpose": "DiabetesCare AI v4.0 Screening & Validation",
            "consent_verified": True,
            "dpdp_compliant": True,
        })

    # ── 1. Auth Endpoints ─────────────────────────────────────────────────────

    @router.post("/api/v1/auth/register", status_code=status.HTTP_201_CREATED)
    def workflow_register(payload: WorkflowRegisterPayload):
        email = _clean_str(payload.email)
        phone = _clean_str(payload.phone)
        username = _clean_str(payload.username)
        worker_id = _clean_str(payload.worker_id)
        full_name = _clean_str(payload.full_name)
        if not full_name:
            raise HTTPException(status_code=400, detail="full_name is required")
        if not payload.password or len(payload.password) < 4:
            raise HTTPException(status_code=400, detail="Password must be at least 4 characters")

        role = (payload.role or "field_worker").strip().lower()
        worker_type = _clean_str(payload.worker_type)
        if role in ("asha", "icds", "cho"):
            worker_type = worker_type or role.upper()
            role = "field_worker"
        if role not in ALLOWED_ROLES:
            raise HTTPException(status_code=400, detail=f"Invalid role '{payload.role}'")

        if worker_type:
            worker_type = worker_type.upper()
            if worker_type not in ALLOWED_WORKER_TYPES:
                raise HTTPException(status_code=400, detail="worker_type must be ASHA, ICDS, or CHO")
        elif role == "field_worker":
            worker_type = "ASHA"

        if not any([email, phone, username, worker_id]):
            raise HTTPException(
                status_code=400,
                detail="Provide at least one of email, phone, username, or worker_id",
            )

        conn = _connect(_primary_db())
        try:
            checks = [
                ("email", email, "Email already registered"),
                ("phone", phone, "Phone number already registered"),
                ("username", username, "Username already registered"),
                ("worker_id", worker_id, "Worker ID already registered"),
            ]
            for col, val, msg in checks:
                if val:
                    dup = conn.execute(
                        f"SELECT user_id FROM app_users WHERE LOWER({col}) = LOWER(?)",
                        (val,),
                    ).fetchone()
                    if dup:
                        raise HTTPException(status_code=400, detail=msg)
        finally:
            conn.close()

        if not worker_id:
            prefix = (
                "DOC" if role == "doctor"
                else "MOD" if role == "moderator"
                else "ADMIN" if role == "admin"
                else "PAT" if role == "patient"
                else (worker_type or "FW")
            )
            worker_id = f"{prefix}_{uuid.uuid4().hex[:6].upper()}"

        assigned_mod_id = _clean_str(payload.assigned_moderator_id)
        assigned_mod_name = None
        if role == "field_worker" and assigned_mod_id:
            conn = _connect(_primary_db())
            try:
                mod_row = conn.execute(
                    """
                    SELECT user_id, full_name, role, status
                    FROM app_users
                    WHERE LOWER(user_id) = LOWER(?)
                       OR LOWER(COALESCE(worker_id, '')) = LOWER(?)
                       OR LOWER(COALESCE(username, '')) = LOWER(?)
                    LIMIT 1
                    """,
                    (assigned_mod_id, assigned_mod_id, assigned_mod_id),
                ).fetchone()
                if not mod_row or mod_row["role"] != "moderator":
                    raise HTTPException(status_code=400, detail="Selected moderator was not found")
                if mod_row["status"] in ("rejected", "suspended"):
                    raise HTTPException(status_code=400, detail="Selected moderator is not eligible")
                assigned_mod_id = mod_row["user_id"]
                assigned_mod_name = mod_row["full_name"]
            finally:
                conn.close()
        elif role != "field_worker":
            assigned_mod_id = None

        user_id = worker_id
        now_iso = datetime.utcnow().isoformat()
        pw_hash = _hash_password(payload.password)

        def _insert(conn: sqlite3.Connection):
            conn.execute(
                """
                INSERT INTO app_users (
                    user_id, email, phone, username, worker_id, password_hash,
                    full_name, role, worker_type, district, hub_name, specialization,
                    assigned_moderator_id, assigned_moderator_name, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
                """,
                (
                    user_id, email, phone, username, worker_id, pw_hash,
                    full_name, role, worker_type, _clean_str(payload.district),
                    _clean_str(payload.hub_name) or "Midnapore Apex Hub",
                    _clean_str(payload.specialization),
                    assigned_mod_id, assigned_mod_name, now_iso,
                ),
            )
            row = conn.execute("SELECT * FROM app_users WHERE user_id = ?", (user_id,)).fetchone()
            return _serialize_user(row)

        user_obj = _execute_all(_insert)
        return {
            "status": "pending",
            "data": {
                "pending_approval": True,
                "status": "pending",
                "role": user_obj["role"],
                "user_id": user_obj["user_id"],
                "name": user_obj["full_name"],
                "email": user_obj["email"],
                "phone": user_obj["phone"],
                "worker_id": user_obj["worker_id"],
                "worker_type": user_obj["worker_type"],
                "assigned_moderator_id": user_obj["assigned_moderator_id"],
                "assigned_moderator_name": user_obj["assigned_moderator_name"],
                "user": user_obj,
                "message": "Registration submitted. An Administrator must verify and approve your account before login.",
            },
        }

    @router.get("/api/v1/auth/moderators")
    def list_public_moderators():
        """Public directory of registered moderators for Field Worker registration dropdown."""
        conn = _connect(_primary_db())
        try:
            rows = conn.execute(
                """
                SELECT user_id, full_name, username, worker_id, district, status, created_at
                FROM app_users
                WHERE LOWER(role) = 'moderator'
                  AND LOWER(COALESCE(status, 'active')) NOT IN ('rejected', 'suspended')
                ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC
                """
            ).fetchall()
            moderators = [
                {
                    "user_id": r["user_id"],
                    "full_name": r["full_name"],
                    "name": r["full_name"],
                    "username": r["username"],
                    "worker_id": r["worker_id"],
                    "district": r["district"],
                    "status": r["status"],
                    "created_at": r["created_at"],
                }
                for r in rows
            ]
        finally:
            conn.close()
        return {"moderators": moderators}

    @router.post("/api/v1/auth/login")
    @router.post("/api/v1/auth/doctor/login")
    def workflow_login(payload: WorkflowLoginPayload):
        ident = (
            _clean_str(payload.identifier)
            or _clean_str(payload.email)
            or _clean_str(payload.phone)
            or _clean_str(payload.username)
            or _clean_str(payload.worker_id)
        )
        if not ident:
            raise HTTPException(
                status_code=400,
                detail="Provide identifier, email, phone, username, or worker_id",
            )

        conn = _connect(_primary_db())
        try:
            row = conn.execute(
                """
                SELECT * FROM app_users
                WHERE LOWER(COALESCE(email, '')) = LOWER(?)
                   OR LOWER(COALESCE(phone, '')) = LOWER(?)
                   OR LOWER(COALESCE(username, '')) = LOWER(?)
                   OR LOWER(COALESCE(worker_id, '')) = LOWER(?)
                LIMIT 1
                """,
                (ident, ident, ident, ident),
            ).fetchone()
        finally:
            conn.close()

        if not row or not _verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid credentials")

        if row["status"] == "pending":
            raise HTTPException(
                status_code=403,
                detail="Account is pending Admin verification. An Administrator must approve your account before you can sign in.",
            )
        if row["status"] == "rejected":
            raise HTTPException(
                status_code=403,
                detail="Your account registration was rejected by the Administrator.",
            )
        if row["status"] != "active":
            raise HTTPException(status_code=403, detail="Account is suspended. Contact administrator.")

        user_obj = _serialize_user(row)
        token = _create_jwt(user_obj)
        return {
            "status": "success",
            "data": {
                "token": token,
                "access_token": token,
                "refresh_token": token,
                "role": user_obj["role"],
                "user_id": user_obj["user_id"],
                "doctor_id": user_obj["worker_id"] if user_obj["role"] == "doctor" else None,
                "name": user_obj["full_name"],
                "email": user_obj["email"],
                "phone": user_obj["phone"],
                "worker_id": user_obj["worker_id"],
                "worker_type": user_obj["worker_type"],
                "user": user_obj,
            },
        }

    @router.get("/api/v1/auth/me")
    def workflow_me(authorization: Optional[str] = Header(default=None)):
        user = _require_user(authorization)
        return {"status": "success", "data": user}

    # ── 2. Submissions Workflow ───────────────────────────────────────────────

    @router.post("/api/v1/submissions", status_code=status.HTTP_201_CREATED)
    @router.post("/api/v1/submissions/", status_code=status.HTTP_201_CREATED)
    def create_submission(
        payload: CreateSubmissionPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        auth_user = _get_user_from_header(authorization)
        if authorization and not auth_user:
            raise HTTPException(status_code=401, detail="Invalid or expired token")

        submitter_id = (auth_user["user_id"] if auth_user else None) or _clean_str(payload.submitted_by_user_id)
        if not submitter_id:
            raise HTTPException(status_code=401, detail="Authentication or submitted_by_user_id required")

        submitter_role = (auth_user["role"] if auth_user else None) or _clean_str(payload.submitter_role) or "field_worker"
        if submitter_role not in ("doctor", "field_worker", "admin"):
            raise HTTPException(status_code=403, detail="Only doctors or field workers can create submissions")

        submitter_name = (auth_user["full_name"] if auth_user else None) or _clean_str(payload.submitted_by_name) or submitter_id
        worker_type = (auth_user.get("worker_type") if auth_user else None) or _clean_str(payload.worker_type)
        district = _clean_str(payload.district) or (auth_user.get("district") if auth_user else None)
        assigned_mod_id = auth_user.get("assigned_moderator_id") if auth_user else None
        assigned_mod_name = auth_user.get("assigned_moderator_name") if auth_user else None
        if not assigned_mod_id and submitter_id:
            conn_lookup = _connect(_primary_db())
            try:
                u_row = conn_lookup.execute(
                    "SELECT assigned_moderator_id, assigned_moderator_name FROM app_users WHERE user_id = ?",
                    (submitter_id,),
                ).fetchone()
                if u_row:
                    assigned_mod_id = u_row["assigned_moderator_id"]
                    assigned_mod_name = u_row["assigned_moderator_name"]
            finally:
                conn_lookup.close()

        patient_id = _clean_str(payload.patient_id)
        if payload.original_submission_id and not patient_id:
            orig = _fetch_submission_full(payload.original_submission_id)
            if orig:
                patient_id = orig["patient_id"]
        if not patient_id:
            patient_id = f"PAT_KGP_{uuid.uuid4().hex[:6].upper()}"

        submission_id = f"SUB_{uuid.uuid4().hex[:10].upper()}"
        segment = _normalize_segment(payload.segment)
        now_iso = datetime.utcnow().isoformat()
        bp_sys = payload.bp_systolic if payload.bp_systolic is not None else payload.patient_bp_systolic
        bp_dia = payload.bp_diastolic if payload.bp_diastolic is not None else payload.patient_bp_diastolic
        sugar = payload.blood_sugar if payload.blood_sugar is not None else payload.patient_blood_sugar
        comorb = payload.comorbidities if payload.comorbidities is not None else payload.patient_comorbidities
        comorb_json = json.dumps(comorb if comorb is not None else [])

        def _insert(conn: sqlite3.Connection):
            conn.execute(
                """
                INSERT INTO workflow_submissions (
                    submission_id, patient_id, submitted_by_user_id, submitted_by_name,
                    submitter_role, worker_type, assigned_moderator_id, assigned_moderator_name,
                    segment, status, is_followup, original_submission_id,
                    patient_name, patient_age, patient_weight_kg, bp_systolic, bp_diastolic,
                    blood_sugar, comorbidities_json, district, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    submission_id, patient_id, submitter_id, submitter_name,
                    submitter_role, worker_type, assigned_mod_id, assigned_mod_name,
                    segment, 1 if (payload.is_followup or payload.original_submission_id) else 0,
                    payload.original_submission_id, _clean_str(payload.patient_name),
                    payload.patient_age, payload.patient_weight_kg, bp_sys, bp_dia,
                    sugar, comorb_json, district, now_iso, now_iso,
                ),
            )

        _execute_all(_insert)
        return _fetch_submission_full(submission_id)

    @router.put("/api/v1/submissions/{submission_id}")
    def update_submission(
        submission_id: str,
        payload: UpdateSubmissionPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        actor = _require_user(authorization)
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")

        is_privileged = actor["role"] in ("doctor", "admin")
        can_worker_edit = (
            actor["role"] == "field_worker"
            and sub["submitted_by_user_id"] == actor["user_id"]
            and (
                sub["status"] in ("draft", "rejected")
                or sub.get("edit_request_status") == "approved"
            )
        )
        if not is_privileged and not can_worker_edit:
            raise HTTPException(
                status_code=403,
                detail="Field workers must request and obtain Moderator approval before editing submitted data.",
            )

        if actor["role"] == "field_worker" and any(
            v is not None
            for v in (
                payload.diagnosis,
                payload.severity,
                payload.treatment_needed,
                payload.medication,
            )
        ):
            raise HTTPException(
                status_code=403,
                detail="Field workers cannot edit clinical diagnosis or medication fields.",
            )

        updates: List[str] = []
        params: List[Any] = []
        trimmed_photo_limit: Optional[int] = None

        if payload.segment is not None:
            seg = _normalize_segment(payload.segment)
            updates.append("segment = ?")
            params.append(seg)
            if seg not in SIX_PHOTO_SEGMENTS:
                trimmed_photo_limit = 3

        if payload.patient_name is not None:
            updates.append("patient_name = ?")
            params.append(_clean_str(payload.patient_name))
        if payload.patient_age is not None:
            updates.append("patient_age = ?")
            params.append(payload.patient_age)
        if payload.patient_weight_kg is not None:
            updates.append("patient_weight_kg = ?")
            params.append(payload.patient_weight_kg)

        bp_sys = payload.bp_systolic if payload.bp_systolic is not None else payload.patient_bp_systolic
        bp_dia = payload.bp_diastolic if payload.bp_diastolic is not None else payload.patient_bp_diastolic
        sugar = payload.blood_sugar if payload.blood_sugar is not None else payload.patient_blood_sugar
        comorb = payload.comorbidities if payload.comorbidities is not None else payload.patient_comorbidities

        if bp_sys is not None:
            updates.append("bp_systolic = ?")
            params.append(bp_sys)
        if bp_dia is not None:
            updates.append("bp_diastolic = ?")
            params.append(bp_dia)
        if sugar is not None:
            updates.append("blood_sugar = ?")
            params.append(sugar)
        if comorb is not None:
            updates.append("comorbidities_json = ?")
            params.append(json.dumps(comorb))
        if payload.district is not None:
            updates.append("district = ?")
            params.append(_clean_str(payload.district))

        if is_privileged:
            if payload.diagnosis is not None:
                updates.append("diagnosis = ?")
                params.append(_clean_str(payload.diagnosis))
            if payload.severity is not None:
                updates.append("severity = ?")
                params.append(_clean_str(payload.severity))
            if payload.treatment_needed is not None:
                updates.append("treatment_needed = ?")
                params.append(_clean_str(payload.treatment_needed))
            if payload.medication is not None:
                updates.append("medication = ?")
                params.append(_clean_str(payload.medication))

        now_iso = datetime.utcnow().isoformat()
        updates.extend(["last_edited_at = ?", "last_edited_by = ?", "updated_at = ?"])
        params.extend([now_iso, actor["user_id"], now_iso, submission_id])

        def _update(conn: sqlite3.Connection):
            conn.execute(
                f"UPDATE workflow_submissions SET {', '.join(updates)} WHERE submission_id = ?",
                params,
            )
            if trimmed_photo_limit is not None:
                conn.execute(
                    "DELETE FROM workflow_photos WHERE submission_id = ? AND photo_number > ?",
                    (submission_id, trimmed_photo_limit),
                )

        _execute_all(_update)
        updated = _fetch_submission_full(submission_id)
        if updated and updated.get("submitter_role") == "doctor" and updated.get("status") == "accepted":
            _sync_to_clinical_hub(updated, updated.get("photos") or [])
        return updated

    @router.post("/api/v1/submissions/{submission_id}/request-edit")
    def request_submission_edit(
        submission_id: str,
        payload: RequestEditPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        actor = _require_user(authorization, allowed_roles={"field_worker", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if actor["role"] == "field_worker" and sub["submitted_by_user_id"] != actor["user_id"]:
            raise HTTPException(status_code=403, detail="You can only request edits for your own submissions")
        reason = _clean_str(payload.reason)
        if not reason:
            raise HTTPException(status_code=400, detail="Please enter a reason for requesting an edit")

        now_iso = datetime.utcnow().isoformat()

        def _mark(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET edit_request_status = 'pending',
                    edit_request_reason = ?,
                    edit_requested_at = ?,
                    updated_at = ?
                WHERE submission_id = ?
                """,
                (reason, now_iso, now_iso, submission_id),
            )

        _execute_all(_mark)
        return _fetch_submission_full(submission_id)

    @router.post("/api/v1/submissions/{submission_id}/photos", status_code=status.HTTP_201_CREATED)
    async def upload_submission_photo(
        submission_id: str,
        request: Request,
        authorization: Optional[str] = Header(default=None),
    ):
        _get_user_from_header(authorization)
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")

        segment = (sub.get("segment") or "foot_ulcer").strip().lower()
        is_six_photo = segment in SIX_PHOTO_SEGMENTS
        allowed_nums = PHOTO_TYPE_BY_NUM_6 if is_six_photo else PHOTO_TYPE_BY_NUM
        max_num = 6 if is_six_photo else 3

        content_type = request.headers.get("content-type", "")
        raw_bytes: bytes = b""
        photo_number: int = 1
        photo_type: Optional[str] = None

        if "multipart/form-data" in content_type:
            form = await request.form()
            file_field = form.get("file") or form.get("photo")
            if file_field is None:
                raise HTTPException(status_code=400, detail="Multipart 'file' field is required")
            raw_bytes = await file_field.read()
            pn_raw = form.get("photo_number")
            if pn_raw is None:
                raise HTTPException(status_code=400, detail=f"photo_number (1..{max_num}) is required")
            photo_number = int(pn_raw)
            photo_type = form.get("photo_type")
        else:
            try:
                body = await request.json()
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid JSON or multipart payload")
            b64 = body.get("image_base64") or body.get("photo_data") or ""
            if "," in b64:
                b64 = b64.split(",", 1)[1]
            try:
                raw_bytes = base64.b64decode(b64)
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid base64 image data")
            if body.get("photo_number") is None:
                raise HTTPException(status_code=400, detail=f"photo_number (1..{max_num}) is required")
            photo_number = int(body["photo_number"])
            photo_type = body.get("photo_type")

        if photo_number not in allowed_nums:
            raise HTTPException(
                status_code=400,
                detail=f"photo_number must be 1..{max_num} for segment '{segment}'",
            )
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Uploaded photo is empty")

        resolved_type = (photo_type or allowed_nums[photo_number]).strip().lower()
        nparr = np.frombuffer(raw_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        if img is None:
            raise HTTPException(status_code=400, detail="Could not decode image file")

        # Save original image to STORED_PHOTOS_DIR and durable DB media storage
        ts = _utc_now().strftime("%Y%m%d_%H%M%S")
        orig_name = f"wf_{submission_id}_p{photo_number}_{ts}.jpg"
        orig_path = os.path.join(stored_photos_dir, orig_name)
        cv2.imwrite(orig_path, img)
        ok_enc, enc_buf = cv2.imencode(".jpg", img)
        orig_bytes = enc_buf.tobytes() if ok_enc else raw_bytes
        _save_media_blob(orig_name, submission_id, "image/jpeg", orig_bytes)
        file_url = f"/stored_photos/{orig_name}"

        # Run CV pipeline (quality + coin calibrant + segmentation)
        quality_res = assess_image_quality(img)
        calib_res = detect_calibrant_sticker(img)
        seg_res = segment_and_measure_wound(
            img,
            pixels_per_mm=calib_res["pixels_per_mm"],
            sticker_center=calib_res["center"],
            sticker_radius=calib_res["radius"],
        )

        # Tolerant pass gate for valid device/PC uploads while catching dark/blank/extremely blurry shots
        gray_std = float(np.std(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)))
        blur_score = float(quality_res.get("blur_score", 0.0))
        bright = float(quality_res.get("brightness_mean", 128.0))
        reasons: List[str] = []
        if gray_std < 6.0:
            reasons.append("blank or uniform image")
        if bright < 25.0:
            reasons.append("image is too dark")
        elif bright > 245.0:
            reasons.append("image is severely overexposed")
        if blur_score < 12.0:
            reasons.append("image is extremely blurry")
        photo_passed = len(reasons) == 0

        annotated_url = file_url
        anno_b64 = seg_res.get("annotated_b64")
        if anno_b64:
            try:
                if "," in anno_b64:
                    anno_b64 = anno_b64.split(",", 1)[1]
                anno_bytes = base64.b64decode(anno_b64)
                anno_name = f"wf_{submission_id}_p{photo_number}_{ts}_annotated.jpg"
                with open(os.path.join(stored_photos_dir, anno_name), "wb") as f:
                    f.write(anno_bytes)
                _save_media_blob(anno_name, submission_id, "image/jpeg", anno_bytes)
                annotated_url = f"/stored_photos/{anno_name}"
            except Exception:
                pass

        # Optional ML Wagner grading on close-up (or latest)
        wagner_grade = 1
        try:
            ml_model = get_ml_wound_model()
            if ml_model is not None:
                from PIL import Image
                pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
                pred = ml_model.predict_single(pil_img)
                if "error" not in pred:
                    wagner_grade = int(pred.get("wagner_grade", 1))
        except Exception:
            pass

        photo_id = f"PHT_{uuid.uuid4().hex[:10].upper()}"
        now_iso = datetime.utcnow().isoformat()
        coin_detected = 1 if calib_res.get("sticker_detected") else 0

        def _upsert_photo(conn: sqlite3.Connection):
            conn.execute(
                "DELETE FROM workflow_photos WHERE submission_id = ? AND photo_number = ?",
                (submission_id, photo_number),
            )
            conn.execute(
                """
                INSERT INTO workflow_photos (
                    photo_id, submission_id, photo_number, photo_type, file_url, annotated_url,
                    quality_passed, blur_score, brightness_mean, coin_detected, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    photo_id, submission_id, photo_number, resolved_type, file_url, annotated_url,
                    1 if photo_passed else 0, blur_score, bright, coin_detected, now_iso,
                ),
            )
            conn.execute(
                """
                UPDATE workflow_submissions
                SET ai_wagner_grade = ?, ai_area_cm2 = ?, updated_at = ?
                WHERE submission_id = ?
                """,
                (wagner_grade, seg_res.get("area_cm2"), now_iso, submission_id),
            )

        _execute_all(_upsert_photo)
        return {
            "photo_id": photo_id,
            "submission_id": submission_id,
            "photo_number": photo_number,
            "photo_type": resolved_type,
            "file_url": file_url,
            "annotated_url": annotated_url,
            "quality_passed": photo_passed,
            "rejection_reasons": reasons,
            "blur_score": blur_score,
            "brightness_mean": bright,
            "quality_score": quality_res.get("quality_score", 0.8),
            "coin_detected": bool(coin_detected),
            "warnings": quality_res.get("suggestions", []),
            "measurements": {
                "length_mm": seg_res.get("length_mm"),
                "width_mm": seg_res.get("width_mm"),
                "area_cm2": seg_res.get("area_cm2"),
                "perimeter_mm": seg_res.get("perimeter_mm"),
                "wagner_grade": wagner_grade,
            },
        }

    @router.post("/api/v1/submissions/{submission_id}/reports", status_code=status.HTTP_201_CREATED)
    async def upload_submission_report(
        submission_id: str,
        request: Request,
        authorization: Optional[str] = Header(default=None),
    ):
        _get_user_from_header(authorization)
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")

        content_type = request.headers.get("content-type", "")
        raw_bytes: bytes = b""
        file_name = "medical_report"
        file_type = "application/octet-stream"

        if "multipart/form-data" in content_type:
            form = await request.form()
            f_obj = form.get("file")
            if f_obj is None:
                raise HTTPException(status_code=400, detail="Multipart 'file' is required")
            raw_bytes = await f_obj.read()
            file_name = f_obj.filename or file_name
            file_type = getattr(f_obj, "content_type", None) or file_type
        else:
            body = await request.json()
            b64 = body.get("file_base64") or body.get("file_data") or ""
            if "," in b64:
                b64 = b64.split(",", 1)[1]
            raw_bytes = base64.b64decode(b64)
            file_name = body.get("file_name") or file_name
            file_type = body.get("file_type") or file_type

        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Uploaded report is empty")

        safe_name = "".join(c for c in file_name if c.isalnum() or c in (".", "_", "-")) or "report.bin"
        ts = _utc_now().strftime("%Y%m%d_%H%M%S")
        disk_name = f"reports_{submission_id}_{ts}_{safe_name}"
        with open(os.path.join(stored_photos_dir, disk_name), "wb") as out:
            out.write(raw_bytes)
        _save_media_blob(disk_name, submission_id, file_type or "application/octet-stream", raw_bytes)

        report_id = f"RPT_{uuid.uuid4().hex[:10].upper()}"
        file_url = f"/stored_photos/{disk_name}"
        now_iso = _utc_now_iso()

        def _insert(conn: sqlite3.Connection):
            conn.execute(
                """
                INSERT INTO workflow_reports (report_id, submission_id, file_name, file_url, file_type, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (report_id, submission_id, file_name, file_url, file_type, now_iso),
            )

        _execute_all(_insert)
        return {
            "report_id": report_id,
            "submission_id": submission_id,
            "file_name": file_name,
            "file_url": file_url,
            "file_type": file_type,
            "created_at": now_iso,
        }

    @router.post("/api/v1/submissions/{submission_id}/clinical-note")
    def add_clinical_note(
        submission_id: str,
        payload: ClinicalNotePayload,
        authorization: Optional[str] = Header(default=None),
    ):
        user = _require_user(authorization, allowed_roles={"doctor", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if not _clean_str(payload.diagnosis):
            raise HTTPException(status_code=400, detail="diagnosis is required")

        now_iso = datetime.utcnow().isoformat()

        def _update(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET doctor_id = ?, doctor_name = ?, diagnosis = ?, severity = ?,
                    treatment_needed = ?, medication = ?, updated_at = ?
                WHERE submission_id = ?
                """,
                (
                    user["user_id"], user["full_name"], payload.diagnosis.strip(),
                    _clean_str(payload.severity), _clean_str(payload.treatment_needed),
                    _clean_str(payload.medication), now_iso, submission_id,
                ),
            )

        _execute_all(_update)
        return _fetch_submission_full(submission_id)

    @router.post("/api/v1/submissions/{submission_id}/submit")
    def submit_submission(
        submission_id: str,
        payload: Optional[SubmitBodyPayload] = Body(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        auth_user = _get_user_from_header(authorization)
        if authorization and not auth_user:
            raise HTTPException(status_code=401, detail="Invalid token")

        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if (
            sub["status"] not in ("draft", "rejected")
            and sub.get("edit_request_status") != "approved"
            and sub.get("submitter_role") != "doctor"
        ):
            raise HTTPException(status_code=400, detail=f"Submission already in status '{sub['status']}'")

        now_iso = datetime.utcnow().isoformat()
        # Allow optional inline clinical note fields if doctor passes them on submit
        if payload and payload.diagnosis and sub["submitter_role"] == "doctor":
            def _save_inline(conn: sqlite3.Connection):
                conn.execute(
                    """
                    UPDATE workflow_submissions
                    SET diagnosis = ?, severity = ?, treatment_needed = ?, medication = ?, updated_at = ?
                    WHERE submission_id = ?
                    """,
                    (
                        payload.diagnosis.strip(), _clean_str(payload.severity),
                        _clean_str(payload.treatment_needed), _clean_str(payload.medication),
                        now_iso, submission_id,
                    ),
                )
            _execute_all(_save_inline)
            sub = _fetch_submission_full(submission_id)

        seg = (sub.get("segment") or "foot_ulcer").strip().lower()
        required_nums = {1, 2, 3, 4, 5, 6} if seg in SIX_PHOTO_SEGMENTS else {1, 2, 3}
        photos = sub["photos"]
        photo_nums = {p["photo_number"] for p in photos}
        if not required_nums.issubset(photo_nums):
            req_count = len(required_nums)
            reason = (
                f"All {req_count} photos are required for segment '{seg}'; uploaded {sorted(photo_nums)}"
            )
            def _fail_count(conn: sqlite3.Connection):
                conn.execute(
                    """
                    UPDATE workflow_submissions
                    SET status = 'rejected', ai_quality_passed = 0, ai_quality_score = 0.0,
                        ai_rejection_reason = ?, updated_at = ?
                    WHERE submission_id = ?
                    """,
                    (reason, now_iso, submission_id),
                )
            _execute_all(_fail_count)
            return _fetch_submission_full(submission_id)

        if sub["submitter_role"] == "doctor" and not _clean_str(sub.get("diagnosis")):
            raise HTTPException(
                status_code=400,
                detail="Clinical note (diagnosis) is required before submitting as a doctor",
            )

        failed_photos = [p for p in photos if not p.get("quality_passed")]
        avg_blur = sum(float(p.get("blur_score") or 0.0) for p in photos) / len(photos)
        quality_score = round(min(1.0, max(0.1, avg_blur / 200.0)), 3)

        if failed_photos:
            bad_nums = ", ".join(str(p["photo_number"]) for p in failed_photos)
            reason = f"AI Quality Check failed on photo(s) {bad_nums} (blur/lighting/blank). Please retake."
            def _fail_ai(conn: sqlite3.Connection):
                conn.execute(
                    """
                    UPDATE workflow_submissions
                    SET status = 'rejected', ai_quality_passed = 0, ai_quality_score = ?,
                        ai_rejection_reason = ?, updated_at = ?
                    WHERE submission_id = ?
                    """,
                    (quality_score, reason, now_iso, submission_id),
                )
            _execute_all(_fail_ai)
            return _fetch_submission_full(submission_id)

        # AI Check Passed!
        conn = _connect(_primary_db())
        try:
            rates = _get_rates(conn)
        finally:
            conn.close()

        next_edit_state = "completed" if sub.get("edit_request_status") == "approved" else sub.get("edit_request_status")

        if sub["submitter_role"] == "doctor":
            def _accept_doc(conn: sqlite3.Connection):
                conn.execute(
                    """
                    UPDATE workflow_submissions
                    SET status = 'accepted', ai_quality_passed = 1, ai_quality_score = ?,
                        ai_rejection_reason = NULL, doctor_id = ?, doctor_name = ?,
                        doctor_completed_at = COALESCE(doctor_completed_at, ?),
                        edit_request_status = ?, updated_at = ?
                    WHERE submission_id = ?
                    """,
                    (
                        quality_score, sub["submitted_by_user_id"], sub["submitted_by_name"],
                        now_iso, next_edit_state, now_iso, submission_id,
                    ),
                )
            _execute_all(_accept_doc)
            _record_payment(
                submission_id, sub["submitted_by_user_id"], sub["submitted_by_name"],
                "doctor", rates["doctor_direct"], "Doctor Direct Submission Accepted",
            )
            _record_payment(
                submission_id, "HELPER_SYSTEM", "Clinical Helper / Assistant",
                "doctor_helper", rates["doctor_helper"], "Assistant/Helper Share",
            )
            updated = _fetch_submission_full(submission_id)
            _sync_to_clinical_hub(updated, photos)
            return updated
        else:
            def _ai_asha(conn: sqlite3.Connection):
                conn.execute(
                    """
                    UPDATE workflow_submissions
                    SET status = 'ai_reviewed', ai_quality_passed = 1, ai_quality_score = ?,
                        ai_rejection_reason = NULL, edit_request_status = ?, updated_at = ?
                    WHERE submission_id = ?
                    """,
                    (quality_score, next_edit_state, now_iso, submission_id),
                )
            _execute_all(_ai_asha)
            return _fetch_submission_full(submission_id)

    @router.get("/api/v1/submissions/my")
    def my_submissions(
        user_id: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        auth_user = _get_user_from_header(authorization)
        uid = (auth_user["user_id"] if auth_user else None) or _clean_str(user_id)
        if not uid:
            raise HTTPException(status_code=401, detail="Authentication or user_id required")

        conn = _connect(_primary_db())
        try:
            rows = conn.execute(
                "SELECT submission_id FROM workflow_submissions WHERE submitted_by_user_id = ? ORDER BY created_at DESC",
                (uid,),
            ).fetchall()
        finally:
            conn.close()

        items = [_fetch_submission_full(r["submission_id"]) for r in rows]
        return {"submissions": [i for i in items if i is not None]}

    @router.get("/api/v1/submissions/{submission_id}")
    def get_submission_detail(submission_id: str, authorization: Optional[str] = Header(default=None)):
        _get_user_from_header(authorization)
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        return sub

    # ── 3. Moderator Queue, Assigned Workers & Review ─────────────────────────

    @router.get("/api/v1/moderator/field-workers")
    def moderator_field_workers(
        moderator_id: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        actor = _require_user(authorization, allowed_roles={"moderator", "admin"})
        target_mod_id = actor["user_id"] if actor["role"] == "moderator" else _clean_str(moderator_id)

        conn = _connect(_primary_db())
        try:
            if target_mod_id:
                worker_rows = conn.execute(
                    """
                    SELECT * FROM app_users
                    WHERE LOWER(role) = 'field_worker'
                      AND LOWER(COALESCE(assigned_moderator_id, '')) = LOWER(?)
                    ORDER BY created_at DESC
                    """,
                    (target_mod_id,),
                ).fetchall()
            else:
                worker_rows = conn.execute(
                    """
                    SELECT * FROM app_users
                    WHERE LOWER(role) = 'field_worker'
                    ORDER BY created_at DESC
                    """
                ).fetchall()

            workers = []
            for r in worker_rows:
                u = _serialize_user(r)
                counts = conn.execute(
                    """
                    SELECT
                        COUNT(*) as total,
                        SUM(CASE WHEN status = 'ai_reviewed' THEN 1 ELSE 0 END) as pending_mod,
                        SUM(CASE WHEN status IN ('moderator_approved', 'accepted') THEN 1 ELSE 0 END) as approved,
                        SUM(CASE WHEN status IN ('moderator_rejected', 'rejected') THEN 1 ELSE 0 END) as rejected
                    FROM workflow_submissions
                    WHERE submitted_by_user_id = ?
                    """,
                    (u["user_id"],),
                ).fetchone()
                u["total_submissions"] = int(counts["total"] or 0)
                u["pending_moderator_count"] = int(counts["pending_mod"] or 0)
                u["approved_count"] = int(counts["approved"] or 0)
                u["rejected_count"] = int(counts["rejected"] or 0)
                workers.append(u)
        finally:
            conn.close()
        return {"field_workers": workers}

    @router.get("/api/v1/moderator/queue")
    def moderator_queue(
        status_filter: str = Query(default="ai_reviewed", alias="status"),
        worker_id: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        actor = _require_user(authorization, allowed_roles={"moderator", "admin"})
        conn = _connect(_primary_db())
        try:
            sql = """
                SELECT ws.submission_id
                FROM workflow_submissions ws
                LEFT JOIN app_users u ON ws.submitted_by_user_id = u.user_id
                WHERE ws.submitter_role = 'field_worker'
            """
            params: List[Any] = []
            if actor["role"] == "moderator":
                sql += """
                  AND (
                      LOWER(COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '')) = LOWER(?)
                      OR COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '') = ''
                  )
                """
                params.append(actor["user_id"])

            if worker_id:
                sql += " AND LOWER(ws.submitted_by_user_id) = LOWER(?)"
                params.append(worker_id.strip())

            if status_filter == "all":
                sql += " AND ws.status IN ('ai_reviewed', 'moderator_approved', 'moderator_rejected', 'accepted') ORDER BY ws.created_at DESC"
            else:
                sql += " AND ws.status = ? ORDER BY ws.created_at ASC"
                params.append(status_filter)

            rows = conn.execute(sql, params).fetchall()
        finally:
            conn.close()

        items = [_fetch_submission_full(r["submission_id"]) for r in rows]
        return {"queue": [i for i in items if i is not None]}

    @router.post("/api/v1/moderator/{submission_id}/approve")
    def moderator_approve(
        submission_id: str,
        payload: Optional[ModeratorApprovePayload] = Body(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        mod = _require_user(authorization, allowed_roles={"moderator", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if mod["role"] == "moderator":
            owner_mod = sub.get("assigned_moderator_id")
            if owner_mod and owner_mod.lower() != mod["user_id"].lower():
                raise HTTPException(status_code=403, detail="This submission belongs to a field worker assigned to another moderator")
        if sub["status"] != "ai_reviewed":
            raise HTTPException(status_code=400, detail=f"Submission status is '{sub['status']}', expected 'ai_reviewed'")

        now_iso = datetime.utcnow().isoformat()
        note = _clean_str(payload.note) if payload else None

        def _approve(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET status = 'moderator_approved', moderator_id = ?, moderator_name = ?,
                    moderator_decision = 'approved', moderator_note = ?,
                    moderator_reviewed_at = ?, updated_at = ?
                WHERE submission_id = ?
                """,
                (mod["user_id"], mod["full_name"], note, now_iso, now_iso, submission_id),
            )
            return _get_rates(conn)["moderator"]

        mod_rate = _execute_all(_approve)
        _record_payment(
            submission_id, mod["user_id"], mod["full_name"],
            "moderator", mod_rate, "Moderator Verification",
        )
        return _fetch_submission_full(submission_id)

    @router.post("/api/v1/moderator/{submission_id}/reject")
    def moderator_reject(
        submission_id: str,
        payload: ModeratorRejectPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        mod = _require_user(authorization, allowed_roles={"moderator", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if mod["role"] == "moderator":
            owner_mod = sub.get("assigned_moderator_id")
            if owner_mod and owner_mod.lower() != mod["user_id"].lower():
                raise HTTPException(status_code=403, detail="This submission belongs to a field worker assigned to another moderator")
        if sub["status"] != "ai_reviewed":
            raise HTTPException(status_code=400, detail=f"Submission status is '{sub['status']}', expected 'ai_reviewed'")
        if not _clean_str(payload.reason):
            raise HTTPException(status_code=400, detail="Rejection reason is required")

        now_iso = datetime.utcnow().isoformat()

        def _reject(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET status = 'moderator_rejected', moderator_id = ?, moderator_name = ?,
                    moderator_decision = 'rejected', moderator_note = ?,
                    moderator_reviewed_at = ?, updated_at = ?
                WHERE submission_id = ?
                """,
                (mod["user_id"], mod["full_name"], payload.reason.strip(), now_iso, now_iso, submission_id),
            )

        _execute_all(_reject)
        return _fetch_submission_full(submission_id)

    @router.post("/api/v1/moderator/{submission_id}/revert")
    def moderator_revert_approval(
        submission_id: str,
        payload: Optional[ModeratorRevertPayload] = Body(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        mod = _require_user(authorization, allowed_roles={"moderator", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if mod["role"] == "moderator":
            owner_mod = sub.get("assigned_moderator_id")
            if owner_mod and owner_mod.lower() != mod["user_id"].lower():
                raise HTTPException(
                    status_code=403,
                    detail="This submission belongs to a field worker assigned to another moderator",
                )
        if sub["status"] != "moderator_approved":
            raise HTTPException(
                status_code=400,
                detail=f"Only 'moderator_approved' records can be reverted (currently '{sub['status']}').",
            )

        now_iso = datetime.utcnow().isoformat()
        note = _clean_str(payload.reason if payload else None) or "Approval cancelled/reverted by moderator"

        def _revert(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET status = 'ai_reviewed',
                    moderator_decision = 'reverted',
                    moderator_note = ?,
                    moderator_reviewed_at = ?,
                    updated_at = ?
                WHERE submission_id = ?
                """,
                (note, now_iso, now_iso, submission_id),
            )
            conn.execute(
                "DELETE FROM workflow_payments WHERE submission_id = ? AND role = 'moderator' AND status != 'paid'",
                (submission_id,),
            )

        _execute_all(_revert)
        return _fetch_submission_full(submission_id)

    @router.get("/api/v1/moderator/edit-requests")
    def moderator_edit_requests(
        status_filter: str = Query(default="pending", alias="status"),
        authorization: Optional[str] = Header(default=None),
    ):
        actor = _require_user(authorization, allowed_roles={"moderator", "admin"})
        conn = _connect(_primary_db())
        try:
            sql = """
                SELECT ws.submission_id
                FROM workflow_submissions ws
                LEFT JOIN app_users u ON ws.submitted_by_user_id = u.user_id
                WHERE ws.submitter_role = 'field_worker'
                  AND COALESCE(ws.edit_request_status, '') != ''
            """
            params: List[Any] = []
            if actor["role"] == "moderator":
                sql += """
                  AND (
                      LOWER(COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '')) = LOWER(?)
                      OR COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '') = ''
                  )
                """
                params.append(actor["user_id"])
            if status_filter and status_filter != "all":
                sql += " AND LOWER(ws.edit_request_status) = LOWER(?)"
                params.append(status_filter.strip())
            sql += " ORDER BY CASE WHEN ws.edit_request_status = 'pending' THEN 0 ELSE 1 END, COALESCE(ws.edit_requested_at, ws.updated_at) DESC"
            rows = conn.execute(sql, params).fetchall()
        finally:
            conn.close()
        items = [_fetch_submission_full(r["submission_id"]) for r in rows]
        return {"requests": [i for i in items if i is not None]}

    @router.post("/api/v1/moderator/{submission_id}/edit-approve")
    def moderator_approve_edit_request(
        submission_id: str,
        payload: Optional[ModeratorEditDecisionPayload] = Body(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        mod = _require_user(authorization, allowed_roles={"moderator", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if mod["role"] == "moderator":
            owner_mod = sub.get("assigned_moderator_id")
            if owner_mod and owner_mod.lower() != mod["user_id"].lower():
                raise HTTPException(status_code=403, detail="This submission belongs to a field worker assigned to another moderator")

        now_iso = datetime.utcnow().isoformat()
        note = _clean_str(payload.note) if payload else None

        def _approve_edit(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET edit_request_status = 'approved',
                    edit_reviewed_by = ?,
                    edit_reviewed_at = ?,
                    moderator_note = COALESCE(?, moderator_note),
                    updated_at = ?
                WHERE submission_id = ?
                """,
                (mod["full_name"], now_iso, note, now_iso, submission_id),
            )

        _execute_all(_approve_edit)
        return _fetch_submission_full(submission_id)

    @router.post("/api/v1/moderator/{submission_id}/edit-reject")
    def moderator_reject_edit_request(
        submission_id: str,
        payload: Optional[ModeratorEditDecisionPayload] = Body(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        mod = _require_user(authorization, allowed_roles={"moderator", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if mod["role"] == "moderator":
            owner_mod = sub.get("assigned_moderator_id")
            if owner_mod and owner_mod.lower() != mod["user_id"].lower():
                raise HTTPException(status_code=403, detail="This submission belongs to a field worker assigned to another moderator")

        now_iso = datetime.utcnow().isoformat()
        reason = _clean_str(payload.reason if payload else None) or _clean_str(payload.note if payload else None) or "Edit request declined"

        def _reject_edit(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET edit_request_status = 'rejected',
                    edit_reviewed_by = ?,
                    edit_reviewed_at = ?,
                    moderator_note = ?,
                    updated_at = ?
                WHERE submission_id = ?
                """,
                (mod["full_name"], now_iso, reason, now_iso, submission_id),
            )

        _execute_all(_reject_edit)
        return _fetch_submission_full(submission_id)

    # ── 4. Doctor Validation Queue (ASHA/ICDS/CHO records) ────────────────────

    @router.get("/api/v1/doctor/queue")
    def doctor_validation_queue(authorization: Optional[str] = Header(default=None)):
        _require_user(authorization, allowed_roles={"doctor", "admin"})
        conn = _connect(_primary_db())
        try:
            rows = conn.execute(
                """
                SELECT submission_id FROM workflow_submissions
                WHERE status = 'moderator_approved' AND submitter_role = 'field_worker'
                ORDER BY created_at ASC
                """
            ).fetchall()
        finally:
            conn.close()
        items = [_fetch_submission_full(r["submission_id"]) for r in rows]
        return {"queue": [i for i in items if i is not None]}

    @router.post("/api/v1/doctor/{submission_id}/validate")
    def doctor_validate_submission(
        submission_id: str,
        payload: ClinicalNotePayload,
        authorization: Optional[str] = Header(default=None),
    ):
        doc = _require_user(authorization, allowed_roles={"doctor", "admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        if sub["status"] != "moderator_approved":
            raise HTTPException(
                status_code=400,
                detail=f"Submission must be 'moderator_approved' before doctor validation (currently '{sub['status']}')",
            )
        if not _clean_str(payload.diagnosis):
            raise HTTPException(status_code=400, detail="diagnosis is required")

        now_iso = datetime.utcnow().isoformat()

        def _validate(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET status = 'accepted', doctor_id = ?, doctor_name = ?,
                    diagnosis = ?, severity = ?, treatment_needed = ?, medication = ?,
                    doctor_completed_at = ?, updated_at = ?
                WHERE submission_id = ?
                """,
                (
                    doc["user_id"], doc["full_name"], payload.diagnosis.strip(),
                    _clean_str(payload.severity), _clean_str(payload.treatment_needed),
                    _clean_str(payload.medication), now_iso, now_iso, submission_id,
                ),
            )
            return _get_rates(conn)

        rates = _execute_all(_validate)
        _record_payment(
            submission_id, sub["submitted_by_user_id"], sub["submitted_by_name"],
            "field_worker", rates["field_worker"], "Field Collector Record Accepted",
        )
        _record_payment(
            submission_id, doc["user_id"], doc["full_name"],
            "doctor", rates["doctor_validation"], "Doctor Clinical Note & Validation",
        )

        updated = _fetch_submission_full(submission_id)
        _sync_to_clinical_hub(updated, updated["photos"])
        return updated

    # ── 5. User Payments ──────────────────────────────────────────────────────

    @router.get("/api/v1/payments/my")
    def my_payments(
        user_id: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        auth_user = _get_user_from_header(authorization)
        uid = (auth_user["user_id"] if auth_user else None) or _clean_str(user_id)
        if not uid:
            raise HTTPException(status_code=401, detail="Authentication or user_id required")

        conn = _connect(_primary_db())
        try:
            rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM workflow_payments WHERE user_id = ? ORDER BY created_at DESC",
                    (uid,),
                ).fetchall()
            ]
        finally:
            conn.close()

        total_pending_credit = sum(float(r["amount"]) for r in rows if r["status"] == "pending_credit")
        total_paid = sum(float(r["amount"]) for r in rows if r["status"] == "paid")
        total_credited = sum(float(r["amount"]) for r in rows if r["status"] == "credited")
        total_earned = total_credited + total_paid
        return {
            "payments": rows,
            "total_earned": total_earned,
            "total_paid": total_paid,
            "total_credited": total_credited,
            "total_pending_credit": total_pending_credit,
        }

    # ── 6. Admin Endpoints ────────────────────────────────────────────────────

    @router.get("/api/v1/admin/stats")
    def admin_stats(authorization: Optional[str] = Header(default=None)):
        _require_user(authorization, allowed_roles={"admin"})
        today_prefix = datetime.utcnow().strftime("%Y-%m-%d")
        conn = _connect(_primary_db())
        try:
            users_by_role = {
                r["role"]: r["cnt"]
                for r in conn.execute("SELECT role, COUNT(*) as cnt FROM app_users GROUP BY role").fetchall()
            }
            users_by_status = {
                r["status"]: r["cnt"]
                for r in conn.execute("SELECT status, COUNT(*) as cnt FROM app_users GROUP BY status").fetchall()
            }
            subs_by_status = {
                r["status"]: r["cnt"]
                for r in conn.execute("SELECT status, COUNT(*) as cnt FROM workflow_submissions GROUP BY status").fetchall()
            }
            today_count = conn.execute(
                "SELECT COUNT(*) FROM workflow_submissions WHERE created_at LIKE ?",
                (f"{today_prefix}%",),
            ).fetchone()[0]
            payout_by_role = {
                r["role"]: float(r["total"])
                for r in conn.execute("SELECT role, COALESCE(SUM(amount), 0) as total FROM workflow_payments GROUP BY role").fetchall()
            }
            total_payout = sum(payout_by_role.values())
        finally:
            conn.close()

        return {
            "total_users": sum(users_by_role.values()),
            "users_by_role": users_by_role,
            "users_by_status": users_by_status,
            "pending_users": users_by_status.get("pending", 0),
            "total_submissions": sum(subs_by_status.values()),
            "today_submissions": today_count,
            "pending_moderator": subs_by_status.get("ai_reviewed", 0),
            "pending_doctor": subs_by_status.get("moderator_approved", 0),
            "accepted_count": subs_by_status.get("accepted", 0),
            "rejected_count": subs_by_status.get("rejected", 0) + subs_by_status.get("moderator_rejected", 0),
            "submissions_by_status": subs_by_status,
            "total_payouts": total_payout,
            "payouts_by_role": payout_by_role,
        }

    @router.get("/api/v1/admin/users")
    def admin_users(
        role: Optional[str] = Query(default=None),
        status_filter: Optional[str] = Query(default=None, alias="status"),
        search: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        sql = "SELECT * FROM app_users WHERE 1=1"
        params: List[Any] = []
        if role:
            sql += " AND LOWER(role) = LOWER(?)"
            params.append(role.strip())
        if status_filter:
            sql += " AND LOWER(status) = LOWER(?)"
            params.append(status_filter.strip())
        if search:
            pat = f"%{search.strip()}%"
            sql += """ AND (
                COALESCE(full_name, '') LIKE ? OR COALESCE(email, '') LIKE ?
                OR COALESCE(phone, '') LIKE ? OR COALESCE(username, '') LIKE ?
                OR COALESCE(worker_id, '') LIKE ? OR COALESCE(district, '') LIKE ?
            )"""
            params.extend([pat] * 6)
        sql += " ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC"

        conn = _connect(_primary_db())
        try:
            rows = [_serialize_user(r) for r in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()
        return {"users": rows}

    @router.patch("/api/v1/admin/users/{user_id}")
    def admin_update_user(
        user_id: str,
        payload: AdminUserPatchPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        updates = []
        params: List[Any] = []
        if payload.status:
            st = payload.status.strip().lower()
            if st not in ("pending", "active", "rejected", "suspended"):
                raise HTTPException(status_code=400, detail="status must be 'pending', 'active', 'rejected', or 'suspended'")
            updates.append("status = ?")
            params.append(st)
        if payload.role:
            r = payload.role.strip().lower()
            if r not in ALLOWED_ROLES:
                raise HTTPException(status_code=400, detail="Invalid role")
            updates.append("role = ?")
            params.append(r)
        if payload.district is not None:
            updates.append("district = ?")
            params.append(_clean_str(payload.district))
        if payload.hub_name is not None:
            updates.append("hub_name = ?")
            params.append(_clean_str(payload.hub_name))
        if payload.worker_type is not None:
            updates.append("worker_type = ?")
            params.append(_clean_str(payload.worker_type))
        if payload.assigned_moderator_id is not None:
            mod_ident = _clean_str(payload.assigned_moderator_id)
            if not mod_ident:
                updates.append("assigned_moderator_id = NULL")
                updates.append("assigned_moderator_name = NULL")
            else:
                conn_lookup = _connect(_primary_db())
                try:
                    mod_row = conn_lookup.execute(
                        "SELECT user_id, full_name, role FROM app_users WHERE LOWER(user_id) = LOWER(?) LIMIT 1",
                        (mod_ident,),
                    ).fetchone()
                finally:
                    conn_lookup.close()
                if not mod_row or mod_row["role"] != "moderator":
                    raise HTTPException(status_code=400, detail="Assigned moderator not found")
                updates.append("assigned_moderator_id = ?")
                params.append(mod_row["user_id"])
                updates.append("assigned_moderator_name = ?")
                params.append(mod_row["full_name"])

        if not updates:
            raise HTTPException(status_code=400, detail="No fields to update")

        params.append(user_id)

        def _patch(conn: sqlite3.Connection):
            conn.execute(f"UPDATE app_users SET {', '.join(updates)} WHERE user_id = ?", params)
            row = conn.execute("SELECT * FROM app_users WHERE user_id = ?", (user_id,)).fetchone()
            return _serialize_user(row) if row else None

        updated = _execute_all(_patch)
        if not updated:
            raise HTTPException(status_code=404, detail="User not found")
        return {"user": updated}

    @router.post("/api/v1/admin/users/{user_id}/approve")
    def admin_approve_user(user_id: str, authorization: Optional[str] = Header(default=None)):
        _require_user(authorization, allowed_roles={"admin"})

        def _approve(conn: sqlite3.Connection):
            conn.execute("UPDATE app_users SET status = 'active' WHERE user_id = ?", (user_id,))
            row = conn.execute("SELECT * FROM app_users WHERE user_id = ?", (user_id,)).fetchone()
            return _serialize_user(row) if row else None

        updated = _execute_all(_approve)
        if not updated:
            raise HTTPException(status_code=404, detail="User not found")
        return {"user": updated, "message": "User verified and activated"}

    @router.post("/api/v1/admin/users/{user_id}/reject")
    def admin_reject_user(user_id: str, authorization: Optional[str] = Header(default=None)):
        _require_user(authorization, allowed_roles={"admin"})

        def _reject(conn: sqlite3.Connection):
            conn.execute("UPDATE app_users SET status = 'rejected' WHERE user_id = ?", (user_id,))
            row = conn.execute("SELECT * FROM app_users WHERE user_id = ?", (user_id,)).fetchone()
            return _serialize_user(row) if row else None

        updated = _execute_all(_reject)
        if not updated:
            raise HTTPException(status_code=404, detail="User not found")
        return {"user": updated, "message": "User registration rejected"}

    @router.get("/api/v1/admin/submissions")
    def admin_submissions(
        status_filter: Optional[str] = Query(default=None, alias="status"),
        role: Optional[str] = Query(default=None),
        search: Optional[str] = Query(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        sql = "SELECT submission_id FROM workflow_submissions WHERE 1=1"
        params: List[Any] = []
        if status_filter:
            sql += " AND status = ?"
            params.append(status_filter.strip())
        if role:
            sql += " AND submitter_role = ?"
            params.append(role.strip())
        if search:
            pat = f"%{search.strip()}%"
            sql += " AND (COALESCE(patient_id, '') LIKE ? OR COALESCE(patient_name, '') LIKE ? OR COALESCE(submitted_by_name, '') LIKE ?)"
            params.extend([pat, pat, pat])
        sql += " ORDER BY created_at DESC"

        conn = _connect(_primary_db())
        try:
            ids = [r["submission_id"] for r in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()
        items = [_fetch_submission_full(sid) for sid in ids]
        return {"submissions": [i for i in items if i is not None]}

    @router.post("/api/v1/admin/submissions/{submission_id}/override")
    def admin_override_submission(
        submission_id: str,
        payload: AdminOverridePayload,
        authorization: Optional[str] = Header(default=None),
    ):
        adm = _require_user(authorization, allowed_roles={"admin"})
        sub = _fetch_submission_full(submission_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Submission not found")
        target_status = payload.status.strip().lower()
        if target_status not in ("accepted", "rejected"):
            raise HTTPException(status_code=400, detail="Override status must be 'accepted' or 'rejected'")

        now_iso = datetime.utcnow().isoformat()

        def _override(conn: sqlite3.Connection):
            conn.execute(
                """
                UPDATE workflow_submissions
                SET status = ?, ai_rejection_reason = ?, moderator_note = COALESCE(?, moderator_note),
                    updated_at = ?
                WHERE submission_id = ?
                """,
                (
                    target_status,
                    _clean_str(payload.reason) if target_status == "rejected" else None,
                    _clean_str(payload.reason),
                    now_iso,
                    submission_id,
                ),
            )
            return _get_rates(conn)

        rates = _execute_all(_override)
        if target_status == "accepted":
            if sub["submitter_role"] == "doctor":
                _record_payment(
                    submission_id, sub["submitted_by_user_id"], sub["submitted_by_name"],
                    "doctor", rates["doctor_direct"], "Admin Override Accepted (Doctor)",
                )
            else:
                _record_payment(
                    submission_id, sub["submitted_by_user_id"], sub["submitted_by_name"],
                    "field_worker", rates["field_worker"], "Admin Override Accepted (Collector)",
                )
            updated = _fetch_submission_full(submission_id)
            _sync_to_clinical_hub(updated, updated["photos"])
            return updated

        return _fetch_submission_full(submission_id)

    @router.get("/api/v1/admin/payments")
    def admin_payments(
        role: Optional[str] = Query(default=None),
        status_filter: Optional[str] = Query(default=None, alias="status"),
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        sql = "SELECT * FROM workflow_payments WHERE 1=1"
        params: List[Any] = []
        if role:
            sql += " AND role = ?"
            params.append(role.strip())
        if status_filter:
            sql += " AND status = ?"
            params.append(status_filter.strip())
        sql += " ORDER BY created_at DESC"

        conn = _connect(_primary_db())
        try:
            rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()

        return {
            "payments": rows,
            "total_amount": sum(float(r["amount"]) for r in rows),
        }

    @router.post("/api/v1/admin/payments/{payment_id}/credit")
    def admin_credit_payment(
        payment_id: str,
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})

        def _credit(conn: sqlite3.Connection):
            row = conn.execute("SELECT * FROM workflow_payments WHERE payment_id = ?", (payment_id,)).fetchone()
            if not row:
                return None
            if row["status"] != "paid":
                conn.execute(
                    "UPDATE workflow_payments SET status = 'credited' WHERE payment_id = ?",
                    (payment_id,),
                )
            updated = conn.execute("SELECT * FROM workflow_payments WHERE payment_id = ?", (payment_id,)).fetchone()
            return dict(updated) if updated else None

        updated = _execute_all(_credit)
        if not updated:
            raise HTTPException(status_code=404, detail="Payment not found")
        return {"payment": updated}

    @router.post("/api/v1/admin/payments/manual")
    def admin_create_manual_payment(
        payload: AdminManualPaymentPayload,
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        uid_clean = _clean_str(payload.user_id)
        if not uid_clean:
            raise HTTPException(status_code=400, detail="user_id is required")
        if payload.amount <= 0:
            raise HTTPException(status_code=400, detail="amount must be positive")
        conn = _connect(_primary_db())
        try:
            u = conn.execute(
                "SELECT user_id, full_name, role FROM app_users WHERE LOWER(user_id) = LOWER(?) LIMIT 1",
                (uid_clean,),
            ).fetchone()
        finally:
            conn.close()
        if not u:
            raise HTTPException(status_code=404, detail="Recipient user not found")

        st = (payload.status or "credited").strip().lower()
        if st not in ("credited", "pending_credit", "paid"):
            st = "credited"
        now_iso = datetime.utcnow().isoformat()
        payment_id = f"PAY_{uuid.uuid4().hex[:10].upper()}"
        sub_id = _clean_str(payload.submission_id) or f"MANUAL_{uuid.uuid4().hex[:6].upper()}"
        desc = _clean_str(payload.description) or "Manual Payout Credited by Admin"
        role_val = _clean_str(payload.role) or u["role"]
        paid_at = now_iso if st == "paid" else None

        def _ins(conn: sqlite3.Connection):
            conn.execute(
                """
                INSERT INTO workflow_payments (
                    payment_id, submission_id, user_id, user_name, role,
                    amount, description, status, created_at, paid_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (payment_id, sub_id, u["user_id"], u["full_name"], role_val, float(payload.amount), desc, st, now_iso, paid_at),
            )
            row = conn.execute("SELECT * FROM workflow_payments WHERE payment_id = ?", (payment_id,)).fetchone()
            return dict(row)

        created = _execute_all(_ins)
        return {"payment": created}

    @router.post("/api/v1/admin/payments/{payment_id}/mark-paid")
    def admin_mark_payment_paid(
        payment_id: str,
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})
        now_iso = datetime.utcnow().isoformat()

        def _mark(conn: sqlite3.Connection):
            conn.execute(
                "UPDATE workflow_payments SET status = 'paid', paid_at = ? WHERE payment_id = ?",
                (now_iso, payment_id),
            )
            row = conn.execute("SELECT * FROM workflow_payments WHERE payment_id = ?", (payment_id,)).fetchone()
            return dict(row) if row else None

        updated = _execute_all(_mark)
        if not updated:
            raise HTTPException(status_code=404, detail="Payment not found")
        return {"payment": updated}

    @router.get("/api/v1/admin/rates")
    def admin_get_rates(authorization: Optional[str] = Header(default=None)):
        _require_user(authorization, allowed_roles={"admin"})
        conn = _connect(_primary_db())
        try:
            rates = _get_rates(conn)
        finally:
            conn.close()
        return {"rates": rates}

    @router.put("/api/v1/admin/rates")
    def admin_update_rates(
        rates_payload: Dict[str, float] = Body(...),
        authorization: Optional[str] = Header(default=None),
    ):
        _require_user(authorization, allowed_roles={"admin"})

        def _update(conn: sqlite3.Connection):
            for k, v in rates_payload.items():
                if k in DEFAULT_RATES:
                    conn.execute(
                        "INSERT OR REPLACE INTO workflow_rates (role, amount) VALUES (?, ?)",
                        (k, float(v)),
                    )
            return _get_rates(conn)

        updated = _execute_all(_update)
        return {"rates": updated}

    @router.get("/api/v1/admin/export")
    def admin_export_all(
        format: str = Query(default="json"),
        authorization: Optional[str] = Header(default=None),
    ):
        """Export complete Postgres/SQLite dataset (users, patient submissions, photos, reports, payments) for Admin."""
        _require_user(authorization, allowed_roles={"admin"})
        primary = _primary_db()
        conn = _connect(primary)
        try:
            users = [
                _serialize_user(r)
                for r in conn.execute("SELECT * FROM app_users ORDER BY created_at DESC").fetchall()
            ]
            sub_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM workflow_submissions ORDER BY created_at DESC").fetchall()
            ]
            photo_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM workflow_photos ORDER BY photo_number ASC").fetchall()
            ]
            report_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM workflow_reports ORDER BY created_at ASC").fetchall()
            ]
            payment_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM workflow_payments ORDER BY created_at DESC").fetchall()
            ]
            rates = _get_rates(conn)
            media_cnt_row = conn.execute("SELECT COUNT(*) FROM workflow_media").fetchone()
            media_count = int(media_cnt_row[0]) if media_cnt_row else 0
        finally:
            conn.close()

        photos_by_sub: Dict[str, List[dict]] = {}
        for p in photo_rows:
            photos_by_sub.setdefault(p["submission_id"], []).append(p)
        reports_by_sub: Dict[str, List[dict]] = {}
        for rep in report_rows:
            reports_by_sub.setdefault(rep["submission_id"], []).append(rep)
        payments_by_sub: Dict[str, List[dict]] = {}
        for pay in payment_rows:
            if pay.get("submission_id"):
                payments_by_sub.setdefault(pay["submission_id"], []).append(pay)

        submissions: List[dict] = []
        for s in sub_rows:
            sid = s["submission_id"]
            try:
                s["comorbidities"] = json.loads(s["comorbidities_json"]) if s.get("comorbidities_json") else []
            except Exception:
                s["comorbidities"] = []
            s["is_followup"] = bool(s.get("is_followup"))
            s["ai_quality_passed"] = None if s.get("ai_quality_passed") is None else bool(s.get("ai_quality_passed"))
            s["photos"] = photos_by_sub.get(sid, [])
            s["photo_count"] = len(s["photos"])
            s["reports"] = reports_by_sub.get(sid, [])
            s["payments"] = payments_by_sub.get(sid, [])
            submissions.append(s)

        if format.strip().lower() == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow([
                "submission_id", "patient_id", "patient_name", "patient_age", "patient_weight_kg",
                "bp_systolic", "bp_diastolic", "blood_sugar", "segment", "comorbidities",
                "district", "status", "submitter_role", "submitted_by_name", "assigned_moderator_name",
                "photo_count", "photo_urls", "ai_quality_passed", "ai_quality_score", "ai_wagner_grade",
                "ai_area_cm2", "diagnosis", "severity", "treatment_needed", "medication",
                "doctor_name", "created_at", "updated_at",
            ])
            for s in submissions:
                writer.writerow([
                    s.get("submission_id"), s.get("patient_id"), s.get("patient_name"),
                    s.get("patient_age"), s.get("patient_weight_kg"),
                    s.get("bp_systolic"), s.get("bp_diastolic"), s.get("blood_sugar"),
                    s.get("segment"), "; ".join(s.get("comorbidities") or []),
                    s.get("district"), s.get("status"), s.get("submitter_role"),
                    s.get("submitted_by_name"), s.get("assigned_moderator_name"),
                    s.get("photo_count"),
                    " | ".join(p.get("file_url") or "" for p in s.get("photos") or []),
                    s.get("ai_quality_passed"), s.get("ai_quality_score"), s.get("ai_wagner_grade"),
                    s.get("ai_area_cm2"), s.get("diagnosis"), s.get("severity"),
                    s.get("treatment_needed"), s.get("medication"),
                    s.get("doctor_name"), s.get("created_at"), s.get("updated_at"),
                ])
            return Response(
                content=buf.getvalue(),
                media_type="text/csv; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="arogya_nidaan_clinical_export.csv"'},
            )

        return {
            "exported_at": _utc_now_iso(),
            "database_backend": "postgresql" if is_postgres_target(primary) else "sqlite",
            "summary": {
                "users_count": len(users),
                "submissions_count": len(submissions),
                "photos_count": len(photo_rows),
                "reports_count": len(report_rows),
                "media_blobs_count": media_count,
                "payments_count": len(payment_rows),
            },
            "users": users,
            "submissions": submissions,
            "payments": payment_rows,
            "rates": rates,
        }

    router.ensure_workflow_tables = ensure_workflow_tables  # type: ignore[attr-defined]
    router.get_media_blob = get_media_blob  # type: ignore[attr-defined]
    return router
