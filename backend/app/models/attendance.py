"""Academix AI — Attendance request models."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from app.utils.network import normalise_ranges

Descriptor = list[float]


def check_descriptors(value: list[Descriptor]) -> list[Descriptor]:
    for d in value:
        if len(d) != 128 or not all(-2.0 < x < 2.0 for x in d):
            raise ValueError("Face data is not in the expected format. Please scan again.")
    return value


class FaceEnroll(BaseModel):
    descriptors: list[Descriptor] = Field(min_length=3, max_length=10)
    photo: str = Field(max_length=120_000, pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")
    consent: bool

    _d = field_validator("descriptors")(check_descriptors)


class FaceReview(BaseModel):
    approve: bool


class LocationIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["campus", "room"] = "campus"
    latitude: Optional[float] = Field(None, ge=-90, le=90)
    longitude: Optional[float] = Field(None, ge=-180, le=180)
    radius_m: int = Field(200, ge=10, le=5000)
    ip_ranges: list[str] = Field(default_factory=list, max_length=50)
    is_active: bool = True

    @field_validator("ip_ranges")
    @classmethod
    def _ranges(cls, v: list[str]) -> list[str]:
        return normalise_ranges(v)


class SessionCreate(BaseModel):
    course_id: str
    title: str = Field("", max_length=160)
    location_mode: Literal["class", "campus", "none"] = "class"
    location_id: Optional[str] = None
    latitude: Optional[float] = Field(None, ge=-90, le=90)
    longitude: Optional[float] = Field(None, ge=-180, le=180)
    radius_m: int = Field(60, ge=10, le=5000)
    require_face: bool = True
    require_code: bool = True
    duration_minutes: int = Field(15, ge=1, le=480)
    late_after_minutes: int = Field(10, ge=0, le=480)


class CodeIn(BaseModel):
    code: str = Field(max_length=12)


class CheckIn(BaseModel):
    code: Optional[str] = Field(None, max_length=12)
    code_pass: Optional[str] = Field(None, max_length=60)
    descriptors: list[Descriptor] = Field(default_factory=list, max_length=5)
    challenge_passed: bool = False
    latitude: Optional[float] = Field(None, ge=-90, le=90)
    longitude: Optional[float] = Field(None, ge=-180, le=180)
    accuracy_m: Optional[float] = Field(None, ge=0)
    device_id: Optional[str] = Field(None, max_length=80)

    _d = field_validator("descriptors")(check_descriptors)


class ManualMark(BaseModel):
    status: Literal["present", "late", "absent", "excused"]
    note: Optional[str] = Field(None, max_length=300)
