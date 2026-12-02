from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient

from backend.accounts import COOKIE
from backend.database import connect
from backend.main import create_app


class AccountTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "accounts.sqlite3"
        self.client = self.enter_client()
        self.data = {"email": "sample@example.test", "password": "local-testing"}

    def enter_client(self):
        client = TestClient(create_app(self.db))
        client.__enter__()
        self.addCleanup(client.__exit__, None, None, None)
        return client

    def test_signup_validation_and_login(self):
        self.assertEqual(self.client.post("/auth/signup", json=self.data).status_code, 201)
        self.assertEqual(self.client.post("/auth/signup", json=self.data).status_code, 409)
        old = self.client.cookies.get(COOKIE)
        self.assertEqual(self.client.post("/auth/logout").status_code, 204)
        self.client.cookies.set(COOKIE, old)
        self.assertEqual(self.client.get("/boards").status_code, 401)
        self.client.cookies.clear()
        self.assertEqual(self.client.post("/auth/login", json={**self.data, "password": "incorrect"}).status_code, 401)
        self.assertEqual(self.client.post("/auth/login", json=self.data).status_code, 200)
        with closing(connect(self.db)) as db, db:
            db.execute("UPDATE sessions SET expires=0")
        self.assertEqual(self.client.get("/auth/session").status_code, 401)

    def test_owned_boards_and_legacy_records(self):
        with closing(connect(self.db)) as db, db:
            old = db.execute("INSERT INTO boards(title) VALUES ('legacy')").lastrowid
        first = self.client.post("/auth/signup", json=self.data).json()["boards"][0]["id"]
        second = self.enter_client()
        owned = second.post("/auth/signup", json={**self.data, "email": "another@example.test"}).json()["boards"]
        self.assertEqual([row["id"] for row in second.get("/boards").json()], [owned[0]["id"]])
        for unavailable in (old, first):
            path = f"/boards/{unavailable}"
            self.assertEqual(second.get(path).status_code, 404)
            self.assertEqual(second.post(path + "/ideas", json={"text": "sample"}).status_code, 404)
            self.assertEqual(second.post(path + "/analyze").status_code, 404)
            self.assertEqual(second.delete(path).status_code, 404)
        self.assertEqual(second.post("/auth/logout", headers={"Origin": "https://other.example"}).status_code, 403)
        self.assertEqual(len(second.get("/boards").json()), 1)

    def test_recovery_rotation_settings_and_account_removal(self):
        workspace = self.client.post("/auth/signup", json=self.data).json()
        code = workspace["recovery_code"]
        first = workspace["boards"][0]["id"]
        self.assertEqual(self.client.patch("/auth/profile", json={"name":"팀원"}).json()["user"]["name"], "팀원")
        self.assertEqual(self.client.patch(f"/boards/{first}", json={"title":"새 제목"}).status_code, 200)
        recover = {**self.data, "password":"new-password", "code":code}
        response = self.client.post("/auth/recover", json=recover)
        self.assertEqual(response.status_code, 200)
        self.assertNotEqual(code, response.json()["recovery_code"])
        self.assertEqual(self.client.post("/auth/recover", json=recover).status_code, 400)
        self.assertEqual(self.client.get("/auth/session").status_code, 401)
        self.assertEqual(self.client.post("/auth/login", json=recover).status_code, 200)
        verify = {"current_password":"new-password"}
        self.assertEqual(self.client.post("/auth/security/recovery-code", json=verify).status_code, 200)
        self.assertEqual(self.client.post("/auth/security/password", json={**verify,"password":"updated-password"}).status_code, 200)
        self.assertEqual(self.client.post("/auth/security/delete", json=verify).status_code, 400)
        self.assertEqual(self.client.post("/auth/security/delete", json={"current_password":"updated-password"}).status_code, 200)
        self.assertEqual(self.client.get("/auth/session").status_code, 401)
        with closing(connect(self.db)) as db:
            self.assertIsNone(db.execute("SELECT id FROM boards WHERE id=?",(first,)).fetchone())
