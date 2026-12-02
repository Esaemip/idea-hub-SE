# 기존 Docker Space에 배포하기

새 Docker Space를 만들려면 유료 구독이 필요합니다. CPU Basic의 시간당 요금은 0원이지만, 무료 계정만 사용해야 하는 팀은 신규 Space 생성 단계를 진행하지 마세요. [공식 안내](https://huggingface.co/docs/hub/spaces-overview#hardware-resources)

## 알아 둘 점
- **한동안 아무도 접속하지 않으면 Space가 잠듭니다.** 다시 접속하면 깨어나는 데 1~2분 걸립니다.
- **Space가 재시작되면 메모가 초기화됩니다.** 무료 Space에는 영구 저장소가 없습니다. 재시작은 재배포, 잠든 뒤 깨어날 때 일어납니다. 시연용이나 확인용으로만 쓰고, 중요한 메모는 로컬에 두세요.
- 회원가입하면 계정 전용 첫 보드가 생성됩니다.

## 처음 한 번만 할 일 (저장소 관리자)
이미 사용 승인을 받은 Docker Space가 있는 경우에만 진행합니다.

1. **Settings → Access Tokens**에서 **Write** 권한 토큰을 만들어 복사합니다.
2. GitHub 저장소 **Settings → Secrets and variables → Actions**에서:
   - **Secrets** 탭: `HF_TOKEN` = 3에서 복사한 토큰
   - **Variables** 탭: `HF_SPACE` = `내HF아이디/idea-hub`
3. GitHub **Actions → Hugging Face Spaces 배포 → Run workflow**를 누릅니다.
   이미지를 처음 빌드할 때는 10~20분 걸립니다.
4. 주소 `https://huggingface.co/spaces/내HF아이디/idea-hub`를 팀에 공유합니다.

토큰은 절대 코드나 채팅에 붙여 넣지 말고 GitHub Secrets에만 넣으세요.

## 그다음부터
- `main`에 PR이 합쳐지면 자동으로 다시 배포됩니다.
- 다른 브랜치를 미리 보려면 Actions에서 **Run workflow**를 누르고 브랜치를 고릅니다. 같은 Space를 덮어씁니다.
- 상태 확인: `https://<Space 주소>/api/health` → `"model": "ready"`이면 분류할 준비가 된 것입니다.

## 로컬에서 같은 이미지 확인 (선택)
```
docker build -t idea-hub .
docker run --rm -p 7860:7860 idea-hub
```
http://localhost:7860 에서 열립니다.

## 구조
- `Dockerfile`: 화면을 `VITE_API_BASE_URL=/api`로 빌드하고, CPU 전용 torch와 모델을 이미지에 미리 넣습니다.
- `deploy/server.py`: `/`에서 화면을, `/api`에서 기존 API(`backend.main`)를 제공합니다.
- `.github/workflows/deploy-hf.yml`: 실행에 필요한 폴더만 Space 저장소로 올립니다.
