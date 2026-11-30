"""Authentication endpoint (POST /auth/login)."""

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.repository import Repository
from app.schemas.api import LoginIn, TokenOut
from app.services.auth import create_access_token, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenOut, dependencies=[Depends(enforce_rate_limit)])
async def login(body: LoginIn, repo: Repository = Depends(get_repo)) -> TokenOut:
    user = await repo.get_user_by_username(body.username)
    if not user or not user.active or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
    token = create_access_token(user.username, user.role)
    return TokenOut(access_token=token, username=user.username, role=user.role)
