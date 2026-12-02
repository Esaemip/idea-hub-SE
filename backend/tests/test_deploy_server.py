from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from deploy.server import create_server


class DeployServerTests(unittest.TestCase):
    def test_serves_screen_and_api_from_one_address(self):
        with TemporaryDirectory() as temp:
            static = Path(temp) / "dist"
            static.mkdir()
            (static / "index.html").write_text("<div id=\"root\"></div>", encoding="utf-8")
            server = create_server(Path(temp) / "deploy.sqlite3", static, preload_model=False)
            with TestClient(server) as client:
                self.assertIn('id="root"', client.get("/").text)
                self.assertEqual(client.get("/api/health").json()["status"], "ok")
                self.assertEqual(client.get("/api/boards").status_code, 401)
                client.post("/api/auth/signup", json={"email": "user@example.test", "password": "local-testing"})
                cookies = client.cookies
                boards = client.get("/api/boards").json()
                self.assertEqual([(b["id"], b["title"]) for b in boards], [(1, "내 아이디어 보드")])
                created = client.post("/api/boards/1/ideas", json={"text": "배포 메모"})
                self.assertEqual(created.status_code, 201)
            # 다시 켜도 기본 보드를 하나 더 만들지 않는다.
            with TestClient(create_server(Path(temp) / "deploy.sqlite3", static, preload_model=False)) as client:
                client.cookies.update(cookies)
                self.assertEqual(len(client.get("/api/boards").json()), 1)


if __name__ == "__main__":
    unittest.main()
