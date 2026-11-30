"""FastAPI dependencies for repository, rate limiting, and optional/required JWT auth."""

from typing import Optional
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.repository import Repository, SQLAlchemyRepository
from app.db.session import get_db
from app.services.auth import decode_access_token, rate_limiter

bearer_scheme = HTTPBearer(auto_error=False)


async def get_repo(db: AsyncSession = Depends(get_db)) -> Repository:
    return SQLAlchemyRepository(db)


def enforce_rate_limit(request: Request) -> None:
    rate_limiter.check(request)


def get_current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if creds is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")
    payload = decode_access_token(creds.credentials)
    if not payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    return payload
