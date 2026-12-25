"""Academix AI — Exam request models."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.attendance import Descriptor, check_descriptors


class ExamSettings(BaseModel):
    """Exam rules. The defaults are the strict ones."""

    require_fullscreen: bool = True
    require_camera: bool = True
    require_face: bool = True
    detect_objects: bool = True
    block_copy_paste: bool = True
    shuffle_questions: bool = True
    shuffle_options: bool = True
    # Leaving the exam this many times ends it (2 = one warning, then out).
    max_violations: int = Field(2, ge=1, le=10)
    # Camera flags are judged by AI and can be wrong, so by default they only
    # go to the teacher. Above 0, that many flags end the exam.
    max_flags: int = Field(0, ge=0, le=100)
    # Show the score straight away when every question is marked automatically.
    auto_release: bool = False
    # For an exam in an online course: only after all its lessons are done.
    require_completion: bool = False


class ExamCreate(BaseModel):
    course_id: Optional[str] = None
    learning_course_id: Optional[str] = None
    title: str = Field(min_length=1, max_length=200)
    instructions: Optional[str] = Field(None, max_length=5000)
    duration_minutes: int = Field(60, ge=1, le=600)
    starts_at: datetime
    ends_at: datetime
    pass_percent: int = Field(40, ge=0, le=100)
    settings: ExamSettings = Field(default_factory=ExamSettings)

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("Times must include a timezone")
        return v

    @model_validator(mode="after")
    def _check(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("The exam must end after it starts")
        if bool(self.course_id) == bool(self.learning_course_id):
            raise ValueError("Choose either a class or an online course for this exam")
        return self


class ExamUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    instructions: Optional[str] = Field(None, max_length=5000)
    duration_minutes: int = Field(ge=1, le=600)
    starts_at: datetime
    ends_at: datetime
    pass_percent: int = Field(ge=0, le=100)
    settings: ExamSettings

    _aware = field_validator("starts_at", "ends_at")(ExamCreate._aware.__func__)

    @model_validator(mode="after")
    def _check(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("The exam must end after it starts")
        return self


class CodeTest(BaseModel):
    input: str = Field("", max_length=20_000)
    expected: str = Field(max_length=20_000)
    hidden: bool = False


class QuestionIn(BaseModel):
    type: Literal["mcq", "multi", "true_false", "short", "long", "coding"]
    prompt: str = Field(min_length=1, max_length=10_000)
    options: list[str] = Field(default_factory=list, max_length=10)
    correct: list[int] = Field(default_factory=list, max_length=10)
    model_answer: Optional[str] = Field(None, max_length=10_000)
    marks: float = Field(1, gt=0, le=1000)
    negative_marks: float = Field(0, ge=0, le=1000)
    language: Literal["python", "javascript"] = "python"
    starter_code: str = Field("", max_length=20_000)
    tests: list[CodeTest] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def _check(self):
        if self.type == "true_false":
            self.options = ["True", "False"]
        if self.type in ("mcq", "multi", "true_false"):
            self.options = [o.strip() for o in self.options]
            if len(self.options) < 2 or any(not o for o in self.options):
                raise ValueError("Give at least two options, none of them empty")
            if len(set(self.options)) != len(self.options):
                raise ValueError("Two options are the same")
            self.correct = sorted(set(self.correct))
            if not self.correct or any(not 0 <= c < len(self.options) for c in self.correct):
                raise ValueError("Mark which option is correct")
            if self.type != "multi" and len(self.correct) != 1:
                raise ValueError("This question type has exactly one correct option")
        else:
            self.options, self.correct, self.negative_marks = [], [], 0
        if self.type == "coding" and not self.tests:
            raise ValueError("Add at least one test case to a coding question")
        return self

    def row(self) -> dict[str, Any]:
        coding = self.type == "coding"
        return {
            "type": self.type, "prompt": self.prompt.strip(), "options": self.options, "correct": self.correct,
            "model_answer": (self.model_answer or "").strip() or None,
            "marks": self.marks, "negative_marks": self.negative_marks,
            "config": {"language": self.language, "starter_code": self.starter_code,
                       "tests": [t.model_dump() for t in self.tests]} if coding else {},
        }


class QuestionsIn(BaseModel):
    questions: list[QuestionIn] = Field(max_length=200)


class ImportSet(BaseModel):
    set_id: str


class StartExam(BaseModel):
    exam_code: str = Field(min_length=1, max_length=40)
    descriptors: list[Descriptor] = Field(default_factory=list, max_length=5)
    challenge_passed: bool = False

    _d = field_validator("descriptors")(check_descriptors)


class AnswerIn(BaseModel):
    choice: Optional[list[int]] = Field(None, max_length=10)
    text: Optional[str] = Field(None, max_length=50_000)
    code: Optional[str] = Field(None, max_length=50_000)


class SaveAnswers(BaseModel):
    token: str
    answers: dict[str, AnswerIn] = Field(default_factory=dict, max_length=200)


class EventIn(BaseModel):
    token: str
    kind: str = Field(max_length=40)
    detail: Optional[str] = Field(None, max_length=300)
    snapshot: Optional[str] = Field(None, max_length=80_000, pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")


class FaceCheck(BaseModel):
    token: str
    descriptors: list[Descriptor] = Field(min_length=1, max_length=5)
    snapshot: Optional[str] = Field(None, max_length=80_000, pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")

    _d = field_validator("descriptors")(check_descriptors)


class MarkIn(BaseModel):
    marks: float
    feedback: Optional[str] = Field(None, max_length=3000)


class GradeAttempt(BaseModel):
    marks: dict[str, MarkIn] = Field(max_length=200)


class Reinstate(BaseModel):
    extra_minutes: int = Field(0, ge=0, le=300)


class Release(BaseModel):
    released: bool
