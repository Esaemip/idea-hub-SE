"""Run from the repository root: python -m ai.evaluate_grouping."""
from itertools import combinations

from .grouping import propose_idea_groups

# Synthetic Korean campus board: 10 topics of four, plus 10 unrelated cards.
CASES = """마감 알림|제출 마감일이 다가오면 알려줘|과제 기한 하루 전에 알림 보내기|마감 직전 푸시 알림|제출 기한을 놓치지 않게 미리 알려 주세요
식단|오늘 학생식당 메뉴 보기|오늘의 학식 메뉴 확인|교내 식당에서 오늘 파는 음식 보기|오늘 학식에 뭐 나오는지 보여줘
빈 강의실|비어 있는 강의실 찾기|현재 사용하지 않는 강의실 검색|공강 때 쓸 수 있는 빈 교실 찾기|지금 빈 강의실을 지도에 표시
분실물|교내 분실물 사진 등록|주운 물건 사진 올리기|습득한 물품을 게시판에 올리기|학교에서 주운 지갑 사진 공유
셔틀|셔틀버스 도착 시간 확인|통학버스가 언제 오는지 알려줘|학교 셔틀 도착 예정 시각 보기|정류장에서 셔틀까지 남은 시간 표시
다크 모드|화면을 다크 모드로 전환|앱에 어두운 테마 적용|밤에 검정 배경으로 보기|야간 화면 테마 켜기
스터디원|같이 공부할 팀원 모집|스터디 그룹 멤버 찾기|시험 대비 공부 모임 참가자 구하기|함께 공부할 사람 모집하기
자료 내보내기|보드를 PDF로 내보내기|보드 내용을 PDF 파일로 저장|전체 보드를 PDF 문서로 다운로드|회의 보드를 PDF로 출력
계정 복구|잊어버린 비밀번호 재설정|비밀번호를 잊으면 복구 메일 발송|분실한 계정 암호 다시 설정|메일 링크로 암호 재설정하기
좌석 예약|도서관 열람실 좌석 예약|도서관 자리를 미리 신청|열람실 빈 좌석을 예약해 줘|도서관 좌석을 선점하는 기능
-|강의 녹음 배속 재생|색약 사용자를 위한 팔레트|자전거 고장 신고|축제 부스 결제 영수증 발급|책 표지 바코드 스캔|운동 기록 걸음 수 집계|발표 순서 무작위 추첨|미세먼지 농도 표시|영어 강의 자막 번역|동아리 회비 정산"""


def main():
    ideas = []
    topics = {}
    for line in CASES.splitlines():
        topic, *texts = line.split("|")
        for text in texts:
            i = len(ideas) + 1
            topics[i] = topic if topic != "-" else f"singleton-{i}"
            ideas.append(dict(idea_id=i, text=text, group_id=None, assignment_is_manual=False))
    result = propose_idea_groups(1, list(topics), [], ideas)
    predicted = set()
    seen = list(result["unclassified_idea_ids"])
    for group in result["groups"]:
        ids = sorted(group["idea_ids"])
        seen.extend(ids)
        predicted.update(combinations(ids, 2))
    assert sorted(seen) == list(topics)
    expected = {(a, b) for a, b in combinations(topics, 2) if topics[a] == topics[b]}
    tp = len(predicted & expected)
    fp = len(predicted - expected)
    fn = len(expected - predicted)
    print(f"EVAL tp={tp} fp={fp} fn={fn} precision={tp/max(1,tp+fp):.3f} "
          f"recall={tp/len(expected):.3f} f1={2*tp/(2*tp+fp+fn):.3f} "
          f"unclassified={len(result['unclassified_idea_ids'])}")


if __name__ == "__main__":
    main()
