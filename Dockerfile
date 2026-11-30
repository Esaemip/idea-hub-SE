# Hugging Face Spaces(Docker, 무료 CPU)에서 화면과 API, AI 모델을 한 컨테이너로 실행한다.
# 로컬에서도 확인할 수 있다:
#   docker build -t idea-hub .
#   docker run --rm -p 7860:7860 idea-hub      → http://localhost:7860

# 1) 화면 빌드: API를 같은 주소의 /api 로 부르게 한다.
FROM node:22-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_API_BASE_URL=/api \
    VITE_BOARD_ID=1
RUN npx vite build

# 2) 서버: CPU 전용 torch 를 먼저 깔아 GPU 패키지(수 GB)를 받지 않는다.
FROM python:3.12-slim
RUN useradd -m -u 1000 user
ENV HOME=/home/user \
    HF_HOME=/home/user/.cache/huggingface \
    PYTHONUNBUFFERED=1 \
    IDEA_HUB_DATABASE=/tmp/idea_hub.sqlite3
WORKDIR /home/user/app
COPY backend/requirements.txt backend/requirements.txt
COPY ai/requirements.txt ai/requirements.txt
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r backend/requirements.txt -r ai/requirements.txt
USER user
# 모델을 이미지에 미리 받아 두어 첫 분류 때 다운로드를 기다리지 않게 한다.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('jhgan/ko-sroberta-multitask')"
COPY --chown=user ai/ ai/
COPY --chown=user backend/ backend/
COPY --chown=user deploy/ deploy/
COPY --chown=user --from=frontend /app/frontend/dist frontend/dist
EXPOSE 7860
CMD ["python", "-m", "uvicorn", "deploy.server:app", "--host", "0.0.0.0", "--port", "7860"]
