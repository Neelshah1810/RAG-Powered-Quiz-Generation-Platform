"""
Academix AI — Face profiles.

The browser turns a face into a 128-number descriptor (FaceNet-style, distance
below ~0.6 means "same person"); matching happens here so the stored
descriptors never leave the server. No video is ever uploaded.
"""

from __future__ import annotations

from typing import Optional

import numpy as np
from fastapi import HTTPException, status

from app.database import get_supabase_admin
from app.utils.db import fetch_all, first, now

# Same person. 0.6 is the model's published threshold; stricter here, because
# a wrong accept marks someone else present.
MATCH_DISTANCE = 0.50
# Two different accounts this close are the same face.
DUPLICATE_DISTANCE = 0.38
# Scans of one person within one enrolment must agree with each other.
SELF_DISTANCE = 0.55


def face_distance(scans: list[list[float]], enrolled: list[list[float]]) -> float:
    """Median over the scans of each scan's distance to its nearest enrolled descriptor."""
    a, b = np.asarray(scans, dtype=float), np.asarray(enrolled, dtype=float)
    nearest = np.linalg.norm(a[:, None, :] - b[None, :, :], axis=2).min(axis=1)
    return float(np.median(nearest))


def is_replay(scans: list[list[float]], enrolled: list[list[float]]) -> bool:
    """Live frames always differ a little; identical numbers were copied, not scanned."""
    a, b = np.asarray(scans, dtype=float), np.asarray(enrolled, dtype=float)
    if np.linalg.norm(a[:, None, :] - b[None, :, :], axis=2).min() < 1e-4:
        return True
    return len(a) > 1 and max(np.linalg.norm(a[0] - x) for x in a[1:]) < 1e-4


def get_profile(user_id: str) -> Optional[dict]:
    return first(get_supabase_admin().table("face_profiles").select("*").eq("user_id", user_id))


def enroll(user_id: str, descriptors: list[list[float]], photo: str, consent: bool) -> dict:
    if not consent:
        raise HTTPException(400, "Your consent is needed before a face can be registered.")
    if get_profile(user_id):
        raise HTTPException(409, "Your face is already registered. Delete it first to register again.")
    if is_replay(descriptors, [[9.0] * 128]):
        raise HTTPException(400, "The scans were identical. Please scan your face live.")
    d = np.asarray(descriptors, dtype=float)
    if np.linalg.norm(d[:, None, :] - d[None, :, :], axis=2).max() > SELF_DISTANCE:
        raise HTTPException(400, "The scans do not look like one person. Stay alone in good light and scan again.")

    sb = get_supabase_admin()
    others = fetch_all(lambda: sb.table("face_profiles").select("user_id, descriptors").order("user_id"))
    if any(face_distance(descriptors, o["descriptors"]) < DUPLICATE_DISTANCE for o in others):
        raise HTTPException(
            409, "This face is already registered to another account. Please contact your teacher or admin."
        )
    sb.table("face_profiles").insert({
        "user_id": user_id,
        "descriptors": [[round(x, 6) for x in row] for row in descriptors],
        "photo_data": photo,
        "status": "pending",
        "consent_at": now().isoformat(),
    }).execute()
    return public(get_profile(user_id))


def public(profile: Optional[dict], *, photo: bool = True) -> dict:
    if not profile:
        return {"enrolled": False, "status": None, "photo": None, "created_at": None}
    return {
        "enrolled": True,
        "status": profile["status"],
        "photo": profile.get("photo_data") if photo else None,
        "created_at": profile["created_at"],
    }


def verify(user_id: str, scans: list[list[float]]) -> tuple[bool, float, dict]:
    """(matches, distance, profile). Raises when there is nothing to compare."""
    profile = get_profile(user_id)
    if not profile:
        raise HTTPException(status.HTTP_409_CONFLICT, "Register your face first (Attendance → My Face ID).")
    if not scans:
        raise HTTPException(400, "No face scan received. Please scan your face.")
    if is_replay(scans, profile["descriptors"]):
        raise HTTPException(400, "The face scan was not live. Please scan again.")
    distance = face_distance(scans, profile["descriptors"])
    return distance <= MATCH_DISTANCE, distance, profile


def delete(user_id: str) -> None:
    get_supabase_admin().table("face_profiles").delete().eq("user_id", user_id).execute()


def review(user_id: str, approve: bool, reviewer_id: str) -> None:
    if not get_profile(user_id):
        raise HTTPException(404, "Face profile not found")
    if not approve:
        delete(user_id)
        return
    get_supabase_admin().table("face_profiles").update({
        "status": "approved", "reviewed_by": reviewer_id, "reviewed_at": now().isoformat(),
    }).eq("user_id", user_id).execute()
