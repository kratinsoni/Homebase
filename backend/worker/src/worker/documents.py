from pathlib import Path

from worker.config.settings import settings

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB


def document_path(user_id: str, document_id: str, filename: str) -> Path:
    ext = Path(filename).suffix.lower()
    return Path(settings.upload_dir) / user_id / f"{document_id}{ext}"