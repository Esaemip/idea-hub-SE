# 코드 경로와 재현 방법

아래 경로와 동작은 팀 `main`의 `0efe9a1`에서 확인했다. 실행할 때 현재 파일과 비교하고 달라진 부분은 현재 커밋 기준으로 보고한다.

## 분석 버튼에서 저장까지

| 위치 | 확인할 내용 |
|---|---|
| `frontend/src/App.tsx`, `hooks/useIdeaBoard.ts`, `services/api.ts` (뒤 두 경로도 `frontend/src/` 기준) | 분석 버튼 → `analyzeBoard` → 대기 중인 생성 요청 완료 → `POST /boards/{id}/analyze`에 `{}` 전송 → 응답을 보드에 반영한다. 현재 훅은 API 주소와 유효한 보드 ID로 만든 클라이언트가 있어야 분석한다. |
| `backend/main.py`, `backend/analysis_service.py` | `analyze_board`가 `run_analysis`에 실제 `propose_idea_groups(**request)`를 전달한다. `backend/mock_analysis.py`도 있으므로 실제 호출 위치를 확인한다. 서버는 같은 보드에서 `analyzed_at IS NULL`이고 수동 배정이 아닌 카드만 대상으로 고른다. 본문 수정은 현재 분석 시각을 지우지 않는다. |
| `ai/grouping.py`, `ai/embeddings.py`, `ai/similarity.py` | P2 `idea_id`를 A2의 `id`로 바꾼다. 한글 NFC·공백 정리 후 `jhgan/ko-sroberta-multitask`로 정규화 벡터를 만들고 내적으로 코사인 유사도를 계산한다. 대상과 기존 그룹 소속 카드를 임베딩한다. 기존 미분류 참고 카드는 그룹의 근거로 쓰지 않는다. |
| `propose_idea_groups`, `_cluster` | 기존 그룹의 소속 카드 평균 점수가 기본 0.65 이상이고, 다른 후보가 있다면 단독 1위이며 2위와 0.05 이상 차이가 나야 배정한다. 빈 그룹은 후보에서 빠진다. 나머지는 완전 연결 방식으로 묶으며 모든 쌍이 기본 0.70 이상이어야 한다. 한 장은 미분류로 남는다. 새 그룹명은 대표 문장의 요청형 어미를 일부 제거하고 40자로 제한한다. 세 값은 조정 가능한 구현 기본값이다. |
| `backend/analysis_service.py`, `backend/schema.sql` | AI 응답은 이번 **대상 카드의 추가 배정**이다. 각 대상은 `groups[].idea_ids` 또는 `unclassified_idea_ids`에 한 번 나타나야 한다. 서버가 대상·기존 그룹 ID와 스냅샷을 다시 확인하고 SQLite 트랜잭션에서 새 그룹 ID 발급, 카드 배정, 미분류를 포함한 분석 시각, 이력 완료를 반영한다. 동시 변경은 409, 모델/결과 처리 실패는 503이다. 실패 시 보드 변경을 롤백하고 실패 이력을 따로 기록한다. |

**수동 배정과 화면 표시.** 카드 이동 API는 `assignment_is_manual`을 켠다. 사용자가 직접 미분류로 옮긴 카드와 그룹 삭제로 미분류가 된 카드도 보호한다. 수동 그룹 소속 카드는 신규 배정의 참고가 될 수 있다. 서버는 기존 그룹의 이름을 덮어쓰지 않고 새 그룹에만 제안 이름을 쓴다. `frontend/src/components/BoardCanvas.tsx`에서 고정 배지를 넘기는 조건과 `StickyNote.tsx`의 표시를 확인한다. 이 커밋에서는 그룹 화면의 수동 배정 카드에 그룹 ID가 있을 때 배지가 보인다. 배지가 보이지 않는 수동 미분류 카드도 보호되므로 DB 플래그를 확인한다.

**문서와 구현 비교.** `docs/api-db-contract.md` 5~7절의 UI 응답 예시는 보드 본문을 보여준다. 실제 분석 API는 여기에 `analysis.target_count`와 `analysis.unclassified_count`를 추가한다. P2의 분석 이력은 초안 항목이지만 현재 서버는 `analysis_results`에 실행 상태를 저장한다. P2의 내부 AI 제안 예시와 HTTP 응답은 서로 다른 단계다. 루트와 AI README의 초기 구조 설명보다 실제 라우트·코드·테스트를 먼저 확인한다.

## 실행

저장소 루트에서 작업한다. 백엔드 README는 Python 3.12 이상 환경을 안내한다. AI 기본 테스트는 표준 라이브러리의 모의 인코더로도 실행되며 실제 모델 테스트는 환경 변수로 선택한다.

```powershell
python -m unittest -v ai.test_grouping
python -m unittest discover -s tests -p test_analysis_service.py -v
```

API·DB·화면을 수정하거나 실제 모델을 재현할 때 해당 명령을 선택한다. 기존 가상환경 또는 새 가상환경에서 설치한다. 모델 최초 실행에는 다운로드 또는 준비된 로컬 캐시가 필요하다.

```powershell
python -m pip install -r backend/requirements.txt -r ai/requirements.txt
python -m unittest discover -s backend/tests -v
$env:IDEA_HUB_REAL_MODEL = "1"
python -m unittest -v ai.test_grouping
python -m ai.evaluate_grouping
```

예시 JSON을 실제 AI에 넣어 ID와 배정을 인쇄하는 명령이다. DB에 저장하지 않는다.

```powershell
python -c "import json; from pathlib import Path; from ai.grouping import propose_idea_groups; p=Path('.agents/skills/idea-hub-grouping-review/references/example-board.json'); print(json.dumps(propose_idea_groups(**json.loads(p.read_text(encoding='utf-8'))), ensure_ascii=False, indent=2))"
```

화면 경로를 확인할 때는 `frontend`에서 `npm ci`, `npm test`를 사용한다. API 수동 재현은 `backend/README.md`의 서버 실행법과 별도 테스트 보드를 사용한다. 분석 POST는 SQLite에 실제로 저장하므로 기존 팀 보드를 기준선으로 덮어쓰지 않는다.

## 제안용 입력을 읽는 법

`example-board.json`은 검토 연습용 합성 보드다. 기대하는 의미 분류는 검토자의 제안이며 실제 출력은 실행해서 기록한다.

| 카드 | 확인할 질문 |
|---|---|
| 101, 201 | 기존 101번과 새 201번은 표현이 다른 마감 알림이다. 201번을 기존 10번 그룹에 넣을 근거가 충분한가? |
| 202, 203 | 같은 식단 조회 의도를 새 그룹으로 묶는가? 분리됐다면 쌍 점수를 기록한다. |
| 204, 205 | 204번은 알림을 끄자는 제안이고 205번은 ‘알림’ 한 단어뿐이다. 기존 알림 그룹에 합칠 때와 유보할 때의 근거를 각각 적는다. |
| 102, 103 | 102번은 직접 미분류, 103번은 직접 그룹에 넣은 카드다. 둘은 대상에서 빠져야 하고 10번 그룹의 사용자 지정 이름은 보존돼야 한다. 신규 분석 후 다시 조회해서 배정·플래그·그룹명을 대조한다. |

`ai/evaluate_grouping.py`는 합성 카드 50장으로 첫 분석의 카드 쌍 정밀도·재현율·F1과 미분류 수를 출력한다. 수동 보존·재실행은 `tests/test_analysis_service.py`와 `backend/tests/test_api.py`에서 별도로 확인한다. 모의 벡터 테스트는 분기와 계약을 검증한다. 실제 한국어 분류 품질은 실제 모델 실행과 라벨 근거를 함께 제시한다.
