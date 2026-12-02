import json
import unittest
from unittest.mock import patch

import httpx

from backend.grouping_strategies import analyze_with_fallback

REQUEST = {
    "board_id": 1,
    "board_title": "회의",
    "target_idea_ids": [2, 3],
    "groups": [{"group_id": 10, "name": "수동 이름", "name_is_manual": True}],
    "ideas": [
        {"idea_id": 1, "text": "참고", "group_id": 10, "assignment_is_manual": True},
        {"idea_id": 2, "text": "새 카드", "group_id": None, "assignment_is_manual": False},
        {"idea_id": 3, "text": "다른 카드", "group_id": None, "assignment_is_manual": False},
    ],
}
VALID = {"board_id": 1, "groups": [{"group_id": 10, "name": "수동 이름", "idea_ids": [2]}], "unclassified_idea_ids": [3]}
LOCAL = {"board_id": 1, "groups": [], "unclassified_idea_ids": [2, 3]}


class FallbackTests(unittest.TestCase):
    def local(self, **kwargs):
        self.assertNotIn("board_title", kwargs)
        return LOCAL

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq")
    @patch("backend.grouping_strategies._gemini", return_value=VALID)
    def test_gemini_success(self, gemini, groq):
        self.assertEqual(analyze_with_fallback(REQUEST, self.local), VALID)
        groq.assert_not_called()

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq", return_value=VALID)
    @patch("backend.grouping_strategies._gemini", side_effect=httpx.ConnectError("failure"))
    def test_groq_after_gemini_failure(self, gemini, groq):
        self.assertEqual(analyze_with_fallback(REQUEST, self.local), VALID)
        groq.assert_called_once()

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq", side_effect=httpx.TimeoutException("timeout"))
    @patch("backend.grouping_strategies._gemini", side_effect=json.JSONDecodeError("bad", "", 0))
    def test_local_after_failures(self, gemini, groq):
        self.assertEqual(analyze_with_fallback(REQUEST, self.local), LOCAL)

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._gemini")
    def test_invalid_response_is_retried_with_feedback(self, gemini):
        gemini.side_effect = [
            {"board_id": 1, "groups": [], "unclassified_idea_ids": [2]},
            VALID,
        ]
        result = analyze_with_fallback(REQUEST, self.local)
        self.assertEqual(result, VALID)
        self.assertEqual(result.provider, "gemini")
        self.assertIn("validation_feedback", gemini.call_args_list[1].args[0])

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._gemini")
    def test_503_is_retried(self, gemini):
        response = httpx.Response(503, request=httpx.Request("POST", "https://example.test"))
        gemini.side_effect = [httpx.HTTPStatusError("unavailable", request=response.request, response=response), VALID]
        self.assertEqual(analyze_with_fallback(REQUEST, self.local).provider, "gemini")
        self.assertEqual(gemini.call_count, 2)

    @patch.dict("os.environ", {}, clear=True)
    def test_local_without_keys(self):
        self.assertEqual(analyze_with_fallback(REQUEST, self.local), LOCAL)

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq", return_value=VALID)
    def test_invalid_external_proposals_fall_back(self, groq):
        invalid_results = [
            {"board_id": 1, "groups": [], "unclassified_idea_ids": [2]},
            {"board_id": 1, "groups": [], "unclassified_idea_ids": [2, 2, 3]},
            {"board_id": 1, "groups": [], "unclassified_idea_ids": [1, 2, 3]},
            {"board_id": 1, "groups": [{"group_id": 99, "name": "x", "idea_ids": [2]}], "unclassified_idea_ids": [3]},
        ]
        for result in invalid_results:
            with self.subTest(result=result), patch("backend.grouping_strategies._gemini", return_value=result):
                self.assertEqual(analyze_with_fallback(REQUEST, self.local), VALID)


if __name__ == "__main__":
    unittest.main()
