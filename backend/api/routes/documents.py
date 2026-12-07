from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException, Depends, UploadFile
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from worker.documents import ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, document_path

from services.auth import get_current_user
from worker.db.models import User, Document
from worker.db.session import get_session
from worker.jobqueue.tasks import delete_document_vectors, ingest_document

router = APIRouter(prefix="/documents", tags=["documents"])

class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    filename: str
    size_bytes: int
    status: str
    chunk_count: int
    error: str | None
    created_at: datetime

@router.post("", response_model=DocumentOut, status_code=201)
async def upload_document(file: UploadFile, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)):
    filename = Path(file.filename or "file").name
    if Path(filename).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(415, f"Allowed file types: {sorted(ALLOWED_EXTENSIONS)}")

    doc = Document(user_id=user.id, filename=filename, content_type=file.content_type or "")
    session.add(doc)
    await session.flush()

    dest = document_path(user.id, doc.id, filename)
    dest.parent.mkdir(parents=True, exist_ok=True)

    size=0
    too_large = False
    with dest.open("wb") as out:
        while chunk := await file.read(1024 * 1024):  # 1 MB at a time
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                too_large = True
                break
            out.write(chunk)
    if too_large:
        dest.unlink(missing_ok=True)
        raise HTTPException(413, "The file is larger than 20 MB.")

    doc.size_bytes = size
    await session.commit()

    await ingest_document.kiq(document_id=doc.id)
    return doc

@router.get("", response_model=list[DocumentOut])
async def list_documents(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    rows = await session.scalars(
        select(Document).where(Document.user_id == user.id).order_by(Document.created_at.desc())
    )
    return rows.all()

@router.delete("/{document_id}", status_code=204)
async def delete_document(
    document_id: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    doc = await session.scalar(
        select(Document).where(Document.id == document_id, Document.user_id == user.id)
    )
    if doc is None:
        raise HTTPException(404, "Document not found")

    path = document_path(doc.user_id, doc.id, doc.filename)
    await session.delete(doc)
    await session.commit()  # get_session does not commit on its own

    path.unlink(missing_ok=True)
    # The vector store lives in the worker: remove the chunks there,
    # so the agent can no longer find text from this file.
    await delete_document_vectors.kiq(document_id=document_id)


