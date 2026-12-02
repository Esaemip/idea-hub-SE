"""배포용 진입점: 화면(빌드된 frontend/dist)과 API를 한 주소에서 함께 제공한다.

- 화면: https://<주소>/
- API:  https://<주소>/api/...   (화면은 VITE_API_BASE_URL=/api 로 빌드한다)

로컬 개발(8001 + 5173)에는 쓰지 않는다. 그때는 backend.main:app 을 그대로 실행한다.
"""
from contextlib import asynccontextmanager
from pathlib import Path
import os

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from backend.database import initialize_database
from backend.main import create_app, preload_model_in_background

ROOT = Path(__file__).resolve().parent.parent
DATABASE = Path(os.environ.get("IDEA_HUB_DATABASE", "/tmp/idea_hub.sqlite3"))
STATIC_DIR = Path(os.environ.get("IDEA_HUB_STATIC_DIR", ROOT / "frontend" / "dist"))


def create_server(database_path=DATABASE, static_dir=STATIC_DIR, *, preload_model=True):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # mount 한 하위 앱의 lifespan 은 실행되지 않으므로 여기서 DB 준비를 대신한다.
        initialize_database(database_path)
        if preload_model:
            preload_model_in_background()
        yield

    server = FastAPI(title="Idea Hub", lifespan=lifespan, docs_url=None, redoc_url=None)
    server.mount("/api", create_app(database_path))
    if Path(static_dir).is_dir():
        server.mount("/", StaticFiles(directory=static_dir, html=True), name="frontend")
    return server


app = create_server()
