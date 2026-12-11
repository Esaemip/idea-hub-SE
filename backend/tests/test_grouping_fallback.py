import json
import unittest
from unittest.mock import patch

import httpx

from backend.grouping_strategies import _compact_request, analyze_with_fallback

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
        result = analyze_with_fallback(REQUEST, self.local)
        self.assertEqual(result, VALID)
        self.assertEqual([item["provider"] for item in result.attempts], ["gemini", "groq"])
        self.assertEqual([item["status"] for item in result.attempts], ["network_error", "success"])
        groq.assert_called_once()

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq", side_effect=httpx.TimeoutException("timeout"))
    @patch("backend.grouping_strategies._gemini", side_effect=json.JSONDecodeError("bad", "", 0))
    def test_local_after_failures(self, gemini, groq):
        self.assertEqual(analyze_with_fallback(REQUEST, self.local), LOCAL)

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._gemini")
    def test_retry_omits_saved_group_with_no_new_assignments(self, gemini):
        request = {**REQUEST, "groups": [*REQUEST["groups"], {"group_id": 20, "name": "빈 주제"}]}
        empty_group = {"group_id": 20, "name": "빈 주제", "idea_ids": []}
        gemini.side_effect = [{**VALID, "groups": [*VALID["groups"], empty_group]}, VALID]
        result = analyze_with_fallback(request, self.local)
        self.assertEqual(result, VALID)
        self.assertEqual([step["status"] for step in result.attempts], ["invalid", "success"])
        self.assertIn("Omit groups", gemini.call_args_list[1].args[0]["validation_feedback"])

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
        stages = []
        result = analyze_with_fallback(REQUEST, self.local, lambda provider, attempt: stages.append((provider, attempt)))
        self.assertEqual(result, LOCAL)
        self.assertEqual(stages, [("local", 1)])
        self.assertEqual(result.attempts[0]["status"], "success")

    @patch.dict("os.environ", {"GEMINI_API_KEY": "test", "GROQ_API_KEY": "test"}, clear=True)
    @patch("backend.grouping_strategies._groq", return_value=VALID)
    @patch("backend.grouping_strategies._gemini", side_effect=httpx.TimeoutException("slow"))
    def test_timeout_switches_to_groq_without_retry(self, gemini, groq):
        stages = []
        result = analyze_with_fallback(REQUEST, self.local, lambda provider, attempt: stages.append((provider, attempt)))
        self.assertEqual(result.provider, "groq")
        self.assertEqual(gemini.call_count, 1)
        self.assertEqual(stages, [("gemini", 1), ("groq", 1)])
        self.assertEqual(result.attempts[0]["status"], "timeout")

    def test_external_request_omits_irrelevant_history_and_limits_references(self):
        request = {**REQUEST, "ideas": [
            *REQUEST["ideas"],
            *[{"idea_id": 100 + index, "text": f"참고 {index}", "group_id": 10,
               "assignment_is_manual": False} for index in range(20)],
            *[{"idea_id": 200 + index, "text": f"과거 미분류 {index}", "group_id": None,
               "assignment_is_manual": False} for index in range(30)],
        ]}
        compact = _compact_request(request)
        self.assertEqual({idea["idea_id"] for idea in compact["ideas"]}, {2, 3})
        self.assertLessEqual(len(compact["groups"][0]["reference_ideas"]), 5)
        self.assertNotIn("assignment_is_manual", json.dumps(compact))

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
