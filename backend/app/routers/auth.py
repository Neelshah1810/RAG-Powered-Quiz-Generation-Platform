"""
Academix AI — Auth endpoints.

Accounts are admin-provisioned; there is no public signup (PRD §9).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr

from app.dependencies import CurrentUser, get_current_user, invalidate_user_cache, require_role
from app.utils.concurrency import ThreadedRoute
from app.models.user import (
    LoginRequest,
    LoginResponse,
    RefreshRequest,
    SignUpRequest,
    TokenResponse,
    UserResponse,
    UserUpdate,
)
from app.services import auth_service

# Handlers run in the thread pool so blocking DB calls never stall the event loop.
router = APIRouter(route_class=ThreadedRoute)
_bearer = HTTPBearer(auto_error=False)


@router.post("/login", response_model=LoginResponse)
async def login(data: LoginRequest):
    """Sign in with email and password."""
    return await auth_service.sign_in_user(data)


@router.post("/signup", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def signup(
    data: SignUpRequest,
    current_user: CurrentUser = Depends(require_role("admin")),
):
    """Provision a new account (admin only) and email the person an invitation."""
    profile = await auth_service.sign_up_user(data)
    if data.send_invite:
        from app.services import email_service

        email_service.in_background(
            email_service.send_invitation,
            profile["email"], profile.get("full_name"), profile.get("role", data.role),
            current_user.full_name,
        )
    return profile


class EmailCodeRequest(BaseModel):
    email: EmailStr


_CODE_SENT = {
    "message": "If an account exists for that email, we've sent it a code. Check your inbox (and spam).",
}


@router.post("/email-code")
async def request_login_code(data: EmailCodeRequest):
    """Email a one-time sign-in code (passwordless login)."""
    await auth_service.send_email_code(data.email, "login")
    return _CODE_SENT


@router.post("/password-reset")
async def request_password_reset(data: EmailCodeRequest):
    """Email a password-reset code."""
    await auth_service.send_email_code(data.email, "reset")
    return _CODE_SENT


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(data: RefreshRequest):
    """
    Exchange a refresh token for a new access token.

    Takes the token in the body, not the query string, so it stays out of
    server access logs and browser history.
    """
    return await auth_service.refresh_session(data.refresh_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
):
    """Revoke the current session server-side."""
    if credentials and credentials.credentials:
        await auth_service.sign_out(credentials.credentials)


@router.get("/me", response_model=UserResponse)
async def get_my_profile(current_user: CurrentUser = Depends(get_current_user)):
    """The signed-in user's profile."""
    profile = await auth_service.get_user_profile(current_user.id)
    if not profile:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Profile not found")
    return profile


@router.patch("/me", response_model=UserResponse)
async def update_my_profile(
    data: UserUpdate,
    current_user: CurrentUser = Depends(get_current_user),
):
    """Update your own profile. Role and email are not editable here."""
    updated = await auth_service.update_user_profile(
        current_user.id, data.model_dump(exclude_none=True)
    )
    invalidate_user_cache(current_user.id)
    return updated
