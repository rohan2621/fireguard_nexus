"""Authorities endpoints (GET/POST /authorities)."""

from typing import List
from fastapi import APIRouter, Depends, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.models import Authority
from app.db.repository import Repository
from app.schemas.api import AuthorityCreate, AuthorityOut

router = APIRouter(prefix="/authorities", tags=["authorities"])


@router.get("", response_model=List[AuthorityOut], dependencies=[Depends(enforce_rate_limit)])
async def list_authorities(repo: Repository = Depends(get_repo)) -> List[Authority]:
    return await repo.list_authorities()


@router.post("", response_model=AuthorityOut, status_code=status.HTTP_201_CREATED)
async def create_authority(body: AuthorityCreate, repo: Repository = Depends(get_repo)) -> Authority:
    auth = Authority(
        name=body.name,
        type=body.type,
        phone=body.phone,
        lat=body.lat,
        lon=body.lon,
        district=body.district,
        active=body.active,
    )
    return await repo.create_authority(auth)
