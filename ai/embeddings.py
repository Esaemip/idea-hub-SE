"""Generate normalized embeddings for backend idea records."""
import unicodedata
from functools import lru_cache

MODEL_NAME = "jhgan/ko-sroberta-multitask"


def preprocess_text(text):
    if not isinstance(text, str):
        raise TypeError("idea text must be a string")
    cleaned = " ".join(unicodedata.normalize("NFC", text).split())
    if not cleaned:
        raise ValueError("idea text must contain non-whitespace characters")
    return cleaned


class ModelUnavailable(RuntimeError):
    """모델 패키지나 가중치를 불러오지 못해 재시도만으로는 해결되지 않는다."""


_status = "not_loaded"


def model_status():
    """not_loaded, loading, ready, unavailable 중 하나를 돌려준다."""
    return _status


@lru_cache(maxsize=1)
def _model():
    # 실패는 캐시되지 않으므로 패키지를 고친 뒤 다음 요청에서 다시 시도한다.
    global _status
    _status = "loading"
    try:
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer(MODEL_NAME)
    except Exception as exc:
        _status = "unavailable"
        raise ModelUnavailable(f"{MODEL_NAME} 모델을 불러오지 못했습니다") from exc
    _status = "ready"
    return model


def load_model():
    """서버 시작 시 첫 분석 요청 전에 모델을 미리 불러온다."""
    return _model()


def embed_ideas(ideas):
    """Return one {id, embedding} record per input, preserving input order."""
    rows = [(idea["id"], preprocess_text(idea["text"])) for idea in ideas]
    if not rows:
        return []
    vectors = _model().encode(
        [text for _, text in rows], normalize_embeddings=True, convert_to_numpy=True
    )
    return [
        {"id": idea_id, "embedding": vector.tolist()}
        for (idea_id, _), vector in zip(rows, vectors, strict=True)
    ]
