# 팀원 누구나 볼 수 있는 상시 주소 만들기 (Hugging Face Spaces, 무료)

`main`에 합쳐질 때마다 화면과 API, AI 모델을 한 주소에 자동으로 배포합니다.
Hugging Face의 **무료 CPU(CPU basic)**만 쓰고, 유료 기능(영구 저장소, GPU)은 쓰지 않습니다.

## 알아 둘 점
- **한동안 아무도 접속하지 않으면 Space가 잠듭니다.** 다시 접속하면 깨어나는 데 1~2분 걸립니다.
- **Space가 재시작되면 메모가 초기화됩니다.** 무료 Space에는 영구 저장소가 없습니다. 재시작은 재배포, 잠든 뒤 깨어날 때 일어납니다. 시연용이나 확인용으로만 쓰고, 중요한 메모는 로컬에 두세요.
- 처음 열면 `Idea Hub 데모 보드`(보드 1)가 자동으로 만들어집니다.

## 처음 한 번만 할 일 (저장소 관리자)
1. https://huggingface.co 에 무료로 가입합니다.
2. **New Space**를 누르고 다음과 같이 만듭니다.
   - Space name: 예) `idea-hub`
   - SDK: **Docker** → **Blank**
   - Hardware: **CPU basic (free)**
   - 공개 범위: 팀원 누구나 보려면 **Public**
3. **Settings → Access Tokens**에서 **Write** 권한 토큰을 만들어 복사합니다.
4. GitHub 저장소 **Settings → Secrets and variables → Actions**에서:
   - **Secrets** 탭: `HF_TOKEN` = 3에서 복사한 토큰
   - **Variables** 탭: `HF_SPACE` = `내HF아이디/idea-hub`
5. GitHub **Actions → Hugging Face Spaces 배포 → Run workflow**를 누릅니다.
   이미지를 처음 빌드할 때는 10~20분 걸립니다.
6. 주소 `https://huggingface.co/spaces/내HF아이디/idea-hub`를 팀에 공유합니다.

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
