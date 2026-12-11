"""Email/password accounts and opaque, revocable board sessions."""
from collections import deque
from contextlib import closing
import hashlib
import hmac
import re
import secrets
import sqlite3
import threading
import time

from fastapi import Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from backend.database import connect

COOKIE = "ideahub_session"
LIFETIME = 7 * 86400


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def derive(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 << 20).hex()


def install_accounts(app, database_path):
    attempts = {}
    lock = threading.Lock()
    dummy_salt = secrets.token_bytes(16)

    @app.middleware("http")
    async def protect_browser_requests(request, call_next):
        origin = request.headers.get("origin")
        allowed = {f"{request.url.scheme}://{request.url.netloc}"}
        # A local tunnel terminates TLS before forwarding to the loopback server.
        allowed.add(f"https://{request.url.netloc}")
        if request.url.hostname in {"localhost", "127.0.0.1"}:
            allowed.update({"http://localhost:5173", "http://127.0.0.1:5173"})
        if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in allowed:
            return JSONResponse({"detail": "요청 주소가 올바르지 않습니다."}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    def account(request: Request):
        with closing(connect(database_path)) as db:
            user = db.execute(
                "SELECT a.id,a.email FROM sessions s JOIN accounts a ON a.id=s.account_id "
                "WHERE s.digest=? AND s.expires>?", (digest(request.cookies.get(COOKIE, "")), time.time())
            ).fetchone()
            if user is None:
                raise HTTPException(401, "로그인이 필요합니다.")
            board = request.path_params.get("board_id")
            if board is not None and not db.execute(
                "SELECT 1 FROM board_owners WHERE board_id=? AND account_id=?", (board, user["id"])
            ).fetchone():
                raise HTTPException(404, "보드를 찾을 수 없습니다.")
            return dict(user)

    def display_name(value):
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= 40:
            raise HTTPException(422, "이름을 1~40자로 입력해 주세요.")
        return value.strip()

    def recovery_code():
        text = secrets.token_hex(10).upper()
        return "-".join(text[i:i+5] for i in range(0, len(text), 5))

    def workspace(user, db):
        boards = db.execute(
            "SELECT b.id,b.title,b.updated_at, (SELECT count(*) FROM ideas i WHERE i.board_id=b.id) AS idea_count, "
            "(SELECT count(*) FROM groups g WHERE g.board_id=b.id) AS group_count, "
            "EXISTS(SELECT 1 FROM analysis_results r WHERE r.board_id=b.id AND r.status='completed') AS analyzed "
            "FROM boards b JOIN board_owners o ON b.id=o.board_id WHERE o.account_id=? ORDER BY b.updated_at DESC,b.id DESC", (user["id"],)
        ).fetchall()
        profile = db.execute("SELECT name FROM account_profiles WHERE account_id=?", (user["id"],)).fetchone()
        return {"user": {**user, "name": profile["name"] if profile else user["email"].split("@")[0]}, "boards": [dict(row) for row in boards]}

    def session(db, user, request, response, remember=False):
        token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expires <= ? OR digest=?", (time.time(), digest(request.cookies.get(COOKIE, ""))))
        db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), user["id"], int(time.time()) + LIFETIME))
        response.set_cookie(COOKIE, token, max_age=LIFETIME if remember else None, httponly=True, samesite="lax",
                            secure=request.url.scheme == "https" or request.url.hostname not in {"localhost", "127.0.0.1", "testserver"})
        return workspace(user, db)

    def credentials(request, data):
        ip = request.client.host if request.client else ""
        now = time.monotonic()
        with lock:
            for key in list(attempts):
                if attempts[key][-1] <= now - 60:
                    del attempts[key]
            queue = attempts.setdefault(ip, deque())
            while queue and queue[0] <= now - 60:
                queue.popleft()
            if len(queue) >= 40:
                raise HTTPException(429, "시도가 많습니다. 1분 후 다시 시도해 주세요.")
            queue.append(now)
        email, password = data.get("email"), data.get("password")
        if not isinstance(email, str) or not isinstance(password, str):
            raise HTTPException(422, "이메일과 비밀번호를 입력해 주세요.")
        email = email.strip().lower()
        if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or not 8 <= len(password) <= 128:
            raise HTTPException(422, "이메일 형식과 비밀번호 길이(8~128자)를 확인해 주세요.")
        return email, password

    @app.get("/auth/session")
    def current(user=Depends(account)):
        with closing(connect(database_path)) as db:
            return workspace(user, db)

    @app.post("/auth/signup", status_code=201)
    def signup(data: dict, request: Request, response: Response):
        email, password = credentials(request, data)
        name = display_name(data.get("name", email.split("@")[0]))
        salt = secrets.token_bytes(16)
        stored = salt.hex() + ":" + derive(password, salt)
        with closing(connect(database_path)) as db, db:
            try:
                uid = db.execute("INSERT INTO accounts(email,password_hash) VALUES (?,?)", (email, stored)).lastrowid
            except sqlite3.IntegrityError:
                raise HTTPException(409, "이미 가입한 이메일입니다.") from None
            bid = db.execute("INSERT INTO boards(title) VALUES ('내 아이디어 보드')").lastrowid
            db.execute("INSERT INTO board_owners VALUES (?,?)", (bid, uid))
            code = recovery_code()
            db.execute("INSERT INTO account_profiles VALUES (?,?,?)", (uid, name, digest(code)))
            return {**session(db, {"id": uid, "email": email}, request, response), "recovery_code": code}

    @app.post("/auth/login")
    def login(data: dict, request: Request, response: Response):
        email, password = credentials(request, data)
        with closing(connect(database_path)) as db, db:
            row = db.execute("SELECT * FROM accounts WHERE email=?", (email,)).fetchone()
            salt, expected = row["password_hash"].split(":") if row else (dummy_salt.hex(), "0"*64)
            if not hmac.compare_digest(derive(password, bytes.fromhex(salt)), expected) or row is None:
                raise HTTPException(401, "이메일 또는 비밀번호를 확인해 주세요.")
            # Password reset and session creation must agree on the same credential.
            db.execute("BEGIN IMMEDIATE")
            current = db.execute("SELECT password_hash FROM accounts WHERE id=?", (row["id"],)).fetchone()
            if not current or current[0] != row["password_hash"]:
                raise HTTPException(401, "이메일 또는 비밀번호를 확인해 주세요.")
            return session(db, {"id": row["id"], "email": email}, request, response, data.get("remember") is True)

    @app.post("/auth/recover")
    def recover(data: dict, request: Request):
        email, password = credentials(request, data)
        code = data.get("code")
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT p.* FROM account_profiles p JOIN accounts a ON a.id=p.account_id WHERE a.email=?", (email,)).fetchone()
            if not row or not isinstance(code, str) or not hmac.compare_digest(row["recovery_digest"], digest(code.strip().upper())):
                raise HTTPException(400, "이메일 또는 복구 코드가 맞지 않아요.")
            uid = row["account_id"]
            salt = secrets.token_bytes(16)
            db.execute("UPDATE accounts SET password_hash=? WHERE id=?", (salt.hex()+":"+derive(password,salt),uid))
            new_code = recovery_code()
            db.execute("UPDATE account_profiles SET recovery_digest=? WHERE account_id=?", (digest(new_code),uid))
            db.execute("DELETE FROM sessions WHERE account_id=?", (uid,))
        return {"recovery_code": new_code}

    @app.patch("/auth/profile")
    def profile(data: dict, user=Depends(account)):
        name = display_name(data.get("name"))
        with closing(connect(database_path)) as db, db:
            db.execute("INSERT INTO account_profiles VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET name=excluded.name",
                       (user["id"],name,digest(recovery_code())))
            return workspace(user,db)

    @app.post("/auth/security/{action}")
    def update_security(action: str, data: dict, request: Request, response: Response, user=Depends(account)):
        _, current_password = credentials(request, {"email": user["email"], "password": data.get("current_password")})
        uid = user["id"]
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT password_hash FROM accounts WHERE id=?", (uid,)).fetchone()
            if not row:
                raise HTTPException(401, "로그인이 필요합니다.")
            salt, expected = row[0].split(":")
            if not hmac.compare_digest(expected, derive(current_password, bytes.fromhex(salt))):
                raise HTTPException(400, "현재 비밀번호를 확인해 주세요.")
            if action == "password":
                password = data.get("password")
                if not isinstance(password, str) or not 8 <= len(password) <= 128:
                    raise HTTPException(422, "새 비밀번호는 8~128자로 입력해 주세요.")
                salt = secrets.token_bytes(16)
                db.execute("UPDATE accounts SET password_hash=? WHERE id=?", (salt.hex()+":"+derive(password,salt),uid))
                db.execute("DELETE FROM sessions WHERE account_id=?", (uid,))
                return session(db,user,request,response)
            if action == "recovery-code":
                code = recovery_code()
                db.execute("INSERT INTO account_profiles VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET recovery_digest=excluded.recovery_digest",
                           (uid,user["email"].split("@")[0],digest(code)))
                return {"recovery_code": code}
            if action == "delete":
                db.execute("DELETE FROM boards WHERE id IN (SELECT board_id FROM board_owners WHERE account_id=?)", (uid,))
                db.execute("DELETE FROM accounts WHERE id=?", (uid,))
                response.delete_cookie(COOKIE)
                return {"deleted": True}
            raise HTTPException(404, "요청을 찾을 수 없습니다.")

    @app.post("/auth/logout", status_code=204)
    def logout(request: Request):
        with closing(connect(database_path)) as db, db:
            db.execute("DELETE FROM sessions WHERE digest=?", (digest(request.cookies.get(COOKIE, "")),))
        response = Response(status_code=204)
        response.delete_cookie(COOKIE)
        return response

    return account
