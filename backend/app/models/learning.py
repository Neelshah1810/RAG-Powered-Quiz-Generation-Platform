"""Academix AI — Online course request models."""

from __future__ import annotations

from typing import Literal, Optional
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator, model_validator


def web_url(value: Optional[str]) -> Optional[str]:
    value = (value or "").strip()
    if not value:
        return None
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Enter a full web link starting with https://")
    return value


class LearningCourseIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    summary: Optional[str] = Field(None, max_length=5000)
    category: Optional[str] = Field(None, max_length=80)
    level: Literal["beginner", "intermediate", "advanced"] = "beginner"
    kind: Literal["internal", "external"] = "internal"
    provider: Optional[str] = Field(None, max_length=80)
    external_url: Optional[str] = Field(None, max_length=1000)
    course_id: Optional[str] = None
    estimated_hours: Optional[float] = Field(None, gt=0, le=2000)
    banner_color: str = Field("#4285F4", pattern=r"^#[0-9A-Fa-f]{6}$")

    _u = field_validator("external_url")(web_url)

    @model_validator(mode="after")
    def _check(self):
        if self.kind == "external" and not self.external_url:
            raise ValueError("Add the link to the outside course")
        return self


class QuizQuestion(BaseModel):
    prompt: str = Field(min_length=1, max_length=3000)
    options: list[str] = Field(min_length=2, max_length=8)
    correct: int = Field(ge=0)
    explanation: Optional[str] = Field(None, max_length=2000)

    @model_validator(mode="after")
    def _check(self):
        self.options = [o.strip() for o in self.options]
        if any(not o for o in self.options) or self.correct >= len(self.options):
            raise ValueError("Every exercise question needs filled-in options and a correct one")
        return self


class LessonIn(BaseModel):
    module: str = Field("Module 1", min_length=1, max_length=120)
    position: int = Field(0, ge=0)
    title: str = Field(min_length=1, max_length=200)
    kind: Literal["text", "video", "link", "quiz"]
    content: Optional[str] = Field(None, max_length=100_000)
    url: Optional[str] = Field(None, max_length=1000)
    quiz: list[QuizQuestion] = Field(default_factory=list, max_length=50)
    pass_percent: int = Field(60, ge=0, le=100)
    duration_minutes: Optional[int] = Field(None, ge=1, le=1000)

    _u = field_validator("url")(web_url)

    @model_validator(mode="after")
    def _check(self):
        if self.kind == "text" and not (self.content or "").strip():
            raise ValueError("Write the lesson text")
        if self.kind in ("video", "link") and not self.url:
            raise ValueError("Add the lesson's link")
        if self.kind == "quiz" and not self.quiz:
            raise ValueError("Add at least one exercise question")
        if self.kind != "quiz":
            self.quiz = []
        return self


class Publish(BaseModel):
    published: bool


class QuizAnswers(BaseModel):
    answers: list[Optional[int]] = Field(max_length=50)


class ExternalProgress(BaseModel):
    progress_percent: int = Field(ge=0, le=100)
    certificate_url: Optional[str] = Field(None, max_length=1000)

    _u = field_validator("certificate_url")(web_url)


class ReviewCertificate(BaseModel):
    approve: bool
    note: Optional[str] = Field(None, max_length=500)
