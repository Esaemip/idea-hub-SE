"""보드, 아이디어 카드 및 그룹 API."""

from contextlib import asynccontextmanager, closing, contextmanager
from pathlib import Path
import logging
import json
import threading
import time
import unicodedata

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, StrictInt, field_validator

from backend.accounts import install_accounts
from backend.database import DEFAULT_DATABASE, connect, initialize_database
from backend.analysis_service import StaleAnalysis, run_analysis
from backend.grouping_strategies import analyze_with_fallback
from ai.embeddings import ModelUnavailable, load_model, model_status
from ai.grouping import propose_idea_groups

logger = logging.getLogger(__name__)


def has_visible_text(value: str) -> bool:
    """공백과 제로폭 공백 같은 보이지 않는 문자만 있으면 False."""
    return any(not ch.isspace() and unicodedata.category(ch) != "Cf" for ch in value)


class BoardCreate(BaseModel):
    title: str = Field(min_length=1)

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        if not has_visible_text(value):
            raise ValueError("보드 이름을 입력해 주세요.")
        return value


class DeleteIdeasInput(BaseModel):
    idea_ids: list[StrictInt] | None


class IdeaInput(BaseModel):
    text: str = Field(min_length=1)

    @field_validator("text")
    @classmethod
    def text_must_not_be_blank(cls, value: str) -> str:
        if not has_visible_text(value):
            raise ValueError("아이디어 내용을 입력해 주세요.")
        return value


class GroupInput(BaseModel):
    name: str = Field(min_length=1)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        if not has_visible_text(value):
            raise ValueError("그룹 이름을 입력해 주세요.")
        return value


class IdeaGroupInput(BaseModel):
    group_id: StrictInt | None = Field(ge=1, le=2**63 - 1)


def preload_model_in_background():
    """첫 분석 요청이 모델 다운로드를 기다리지 않게 서버 시작 직후 불러온다."""
    def run():
        try:
            load_model()
        except ModelUnavailable:
            logger.exception("AI 모델을 미리 불러오지 못했습니다. GET /health에서 상태를 확인하세요.")

    threading.Thread(target=run, name="model-preload", daemon=True).start()


def create_app(database_path: str | Path = DEFAULT_DATABASE, *, preload_model: bool = False) -> FastAPI:
    progress_lock = threading.Lock()
    analysis_progress = {}

    def update_analysis_progress(board_id, stage, attempt=1, running=True):
        with progress_lock:
            previous = analysis_progress.get(board_id, {})
            now = time.monotonic()
            analysis_progress[board_id] = {
                "status": "running" if running else stage,
                "stage": stage,
                "attempt": attempt,
                "started_at": previous.get("started_at", now),
                "finished_at": None if running else now,
            }

    def analysis_status(board_id):
        with progress_lock:
            current = analysis_progress.get(board_id)
            if not current:
                return {"status": "idle", "stage": "idle", "attempt": 0, "elapsed_ms": 0}
            return {
                "status": current["status"],
                "stage": current["stage"],
                "attempt": current["attempt"],
                "elapsed_ms": max(0, round(((current.get("finished_at") or time.monotonic()) - current["started_at"]) * 1000)),
            }

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        initialize_database(database_path)
        if preload_model:
            preload_model_in_background()
        yield

    app = FastAPI(title="Idea Hub API", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )

    account = install_accounts(app, database_path)
    boards = APIRouter(dependencies=[Depends(account)])

    def get_board(db, board_id: int):
        board = db.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
        if board is None:
            raise HTTPException(status_code=404, detail="보드를 찾을 수 없습니다.")
        return dict(board)

    def get_idea(db, board_id: int, idea_id: int):
        idea = db.execute(
            "SELECT * FROM ideas WHERE id = ? AND board_id = ?", (idea_id, board_id)
        ).fetchone()
        if idea is None:
            raise HTTPException(status_code=404, detail="아이디어를 찾을 수 없습니다.")
        result = dict(idea)
        result["assignment_is_manual"] = bool(result["assignment_is_manual"])
        return result

    def group_response(row):
        result = dict(row)
        result["name_is_manual"] = bool(result["name_is_manual"])
        return result

    def get_group(db, board_id: int, group_id: int):
        group = db.execute(
            "SELECT * FROM groups WHERE id = ? AND board_id = ?", (group_id, board_id)
        ).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")
        return group_response(group)

    @contextmanager
    def edit_board_groups(board_id: int):
        with closing(connect(database_path)) as db, db:
            # 소속 확인과 변경 사이에 다른 요청이 데이터를 바꾸지 못하게 합니다.
            db.execute("BEGIN IMMEDIATE")
            get_board(db, board_id)
            yield db
            db.execute(
                "UPDATE boards SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
                (board_id,),
            )

    @app.get("/health", summary="서버와 AI 모델 상태")
    def health():
        return {"status": "ok", "model": model_status()}

    @boards.get("/boards")
    def list_boards(user=Depends(account)):
        with closing(connect(database_path)) as db:
            return [dict(row) for row in db.execute("SELECT b.* FROM boards b JOIN board_owners o ON o.board_id=b.id WHERE o.account_id=? ORDER BY b.id", (user["id"],))]

    @boards.post("/boards", status_code=status.HTTP_201_CREATED)
    def create_board(data: BoardCreate, user=Depends(account)):
        with closing(connect(database_path)) as db, db:
            cursor = db.execute("INSERT INTO boards (title) VALUES (?)", (data.title,))
            db.execute("INSERT INTO board_owners VALUES (?, ?)", (cursor.lastrowid, user["id"]))
            return get_board(db, cursor.lastrowid)

    def load_board_detail(board_id: int):
        with closing(connect(database_path)) as db:
            db.execute("BEGIN")
            board = get_board(db, board_id)
            groups = [group_response(row) for row in db.execute(
                "SELECT * FROM groups WHERE board_id = ? ORDER BY id", (board_id,)
            )]
            ideas = [dict(row) for row in db.execute(
                "SELECT * FROM ideas WHERE board_id = ? ORDER BY id", (board_id,)
            )]
            for idea in ideas:
                idea["assignment_is_manual"] = bool(idea["assignment_is_manual"])
            board.update(groups=groups, ideas=ideas)
            return board

    @boards.get("/boards/{board_id}")
    def read_board(board_id: int):
        return load_board_detail(board_id)

    @boards.get("/boards/{board_id}/analysis-status", summary="진행 중인 분석 단계")
    def read_analysis_status(board_id: int):
        with closing(connect(database_path)) as db:
            get_board(db, board_id)
        return analysis_status(board_id)

    @boards.post("/boards/{board_id}/analyze", summary="아이디어 AI 분석")
    def analyze_board(board_id: int):
        # 없는 보드를 먼저 404로 처리하고, 분석 중에는 DB 쓰기 잠금을 잡지 않는다.
        with closing(connect(database_path)) as db:
            get_board(db, board_id)
        with progress_lock:
            current = analysis_progress.get(board_id)
            if current and current["status"] == "running":
                raise HTTPException(status_code=409, detail="이미 분석이 진행 중입니다.")
            analysis_progress[board_id] = {
                "status": "running", "stage": "preparing", "attempt": 1,
                "started_at": time.monotonic(), "finished_at": None,
            }
        progress = lambda stage, attempt=1: update_analysis_progress(board_id, stage, attempt)
        try:
            analysis = run_analysis(
                database_path,
                board_id,
                lambda request: analyze_with_fallback(
                    request, propose_idea_groups, on_progress=progress),
                on_progress=progress,
            )
            update_analysis_progress(board_id, "completed", running=False)
        except StaleAnalysis as exc:
            update_analysis_progress(board_id, "failed", running=False)
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ModelUnavailable as exc:
            update_analysis_progress(board_id, "failed", running=False)
            logger.exception("AI 모델을 불러오지 못해 분석 실패: board_id=%s", board_id)
            raise HTTPException(
                status_code=503,
                detail="AI 모델이 준비되지 않아 분류할 수 없어요. 서버 관리자에게 알려 주세요.",
            ) from exc
        except Exception as exc:
            update_analysis_progress(board_id, "failed", running=False)
            logger.exception("아이디어 분석 실패: board_id=%s", board_id)
            raise HTTPException(status_code=503, detail="분석에 실패했습니다. 잠시 후 다시 시도해 주세요.") from exc
        board = load_board_detail(board_id)
        board["analysis"] = analysis
        return board

    @boards.patch("/boards/{board_id}")
    def rename_board(board_id: int, data: BoardCreate):
        with closing(connect(database_path)) as db, db:
            db.execute("UPDATE boards SET title=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", (data.title.strip(),board_id))
            return get_board(db, board_id)

    @boards.delete("/boards/{board_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_board(board_id: int):
        with closing(connect(database_path)) as db, db:
            get_board(db, board_id)
            db.execute("DELETE FROM boards WHERE id = ?", (board_id,))
        return Response(status_code=204)

    @boards.post("/boards/{board_id}/ideas", status_code=status.HTTP_201_CREATED)
    def create_idea(board_id: int, data: IdeaInput):
        with closing(connect(database_path)) as db, db:
            get_board(db, board_id)
            cursor = db.execute(
                "INSERT INTO ideas (board_id, text) VALUES (?, ?)", (board_id, data.text)
            )
            db.execute("UPDATE boards SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", (board_id,))
            return get_idea(db, board_id, cursor.lastrowid)

    @boards.patch("/boards/{board_id}/ideas/{idea_id}")
    def update_idea(board_id: int, idea_id: int, data: IdeaInput):
        with closing(connect(database_path)) as db, db:
            get_board(db, board_id)
            get_idea(db, board_id, idea_id)
            db.execute("UPDATE ideas SET text = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND board_id = ?", (data.text, idea_id, board_id))
            db.execute("UPDATE boards SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", (board_id,))
            return get_idea(db, board_id, idea_id)

    @boards.post("/boards/{board_id}/ideas/delete", status_code=status.HTTP_204_NO_CONTENT)
    def delete_ideas(board_id: int, data: DeleteIdeasInput):
        with closing(connect(database_path)) as db, db:
            get_board(db, board_id)
            if data.idea_ids is None:
                cursor = db.execute("DELETE FROM ideas WHERE board_id = ?", (board_id,))
            else:
                cursor = db.execute(
                    "DELETE FROM ideas WHERE board_id = ? AND id IN (SELECT value FROM json_each(?))",
                    (board_id, json.dumps(data.idea_ids)),
                )
            if cursor.rowcount:
                db.execute("UPDATE boards SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", (board_id,))
        return Response(status_code=204)

    @boards.delete("/boards/{board_id}/ideas/{idea_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_idea(board_id: int, idea_id: int):
        with closing(connect(database_path)) as db, db:
            get_board(db, board_id)
            get_idea(db, board_id, idea_id)
            db.execute("DELETE FROM ideas WHERE id = ? AND board_id = ?", (idea_id, board_id))
            db.execute("UPDATE boards SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", (board_id,))
        return Response(status_code=204)

    @boards.post("/boards/{board_id}/groups", status_code=status.HTTP_201_CREATED)
    def create_group(board_id: int, data: GroupInput):
        with edit_board_groups(board_id) as db:
            cursor = db.execute(
                "INSERT INTO groups (board_id, name, name_is_manual) VALUES (?, ?, 1)",
                (board_id, data.name),
            )
            return get_group(db, board_id, cursor.lastrowid)

    @boards.patch("/boards/{board_id}/groups/{group_id}")
    def rename_group(board_id: int, group_id: int, data: GroupInput):
        with edit_board_groups(board_id) as db:
            cursor = db.execute(
                """
                UPDATE groups
                SET name = ?, name_is_manual = 1,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE id = ? AND board_id = ?
                """,
                (data.name, group_id, board_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")
            return get_group(db, board_id, group_id)

    @boards.delete(
        "/boards/{board_id}/groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT
    )
    def delete_group(board_id: int, group_id: int):
        with edit_board_groups(board_id) as db:
            db.execute(
                """
                UPDATE ideas
                SET group_id = NULL, assignment_is_manual = 0, analyzed_at = NULL,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE board_id = ? AND group_id = ?
                """,
                (board_id, group_id),
            )
            cursor = db.execute(
                "DELETE FROM groups WHERE id = ? AND board_id = ?", (group_id, board_id)
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")
        return Response(status_code=204)

    @boards.patch("/boards/{board_id}/ideas/{idea_id}/group")
    def move_idea(board_id: int, idea_id: int, data: IdeaGroupInput):
        with edit_board_groups(board_id) as db:
            if data.group_id is not None:
                get_group(db, board_id, data.group_id)
            cursor = db.execute(
                """
                UPDATE ideas
                SET group_id = ?, assignment_is_manual = 1,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE id = ? AND board_id = ?
                """,
                (data.group_id, idea_id, board_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="아이디어를 찾을 수 없습니다.")
            return get_idea(db, board_id, idea_id)

    app.include_router(boards)
    return app


app = create_app(preload_model=True)
