"""Pytest fixtures for FireGuard Nexus."""

import os
import pytest
from fastapi.testclient import TestClient

# Ensure tests use an isolated test DB and disable background demo ticker during tests
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test_fireguard.db"
os.environ["DEMO_MODE"] = "false"

from app.config import get_settings

get_settings.cache_clear()

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    if os.path.exists("test_fireguard.db"):
        os.remove("test_fireguard.db")
    with TestClient(app) as c:
        yield c
    if os.path.exists("test_fireguard.db"):
        try:
            os.remove("test_fireguard.db")
        except PermissionError:
            pass
