import asyncio
import functools

from langchain_core.tools import BaseTool, tool
from redisvl.query import TextQuery
from redisvl.query.filter import Tag
from sqlalchemy import select

from tavily import AsyncTavilyClient

from worker.config.settings import settings
from worker.db.session import SessionLocal


from worker.db.models import Document, ParentChunk

CANDIDATES=30
RERANK_TOP=20
RESULT_PARENTS=4
RRF_K=60

def _rrf(*ranked_lists: list) -> list:
    """Merge ranked lists of keys. A key that is high in several lists wins."""
    scores: dict = {}
    for ranked in ranked_lists:
        for rank, key in enumerate(ranked, start=1):
            scores[key] = scores.get(key, 0.0) + 1.0 / (RRF_K + rank)

    return sorted(scores, key=scores.__getitem__, reverse=True)

def make_search_documents(vector_store, reranker, user_id: str) -> BaseTool:
    user_filter = Tag("user_id") == user_id

    def dense_search(query: str) -> list[tuple[str, str]]:
        docs = vector_store.similarity_search(query, k=CANDIDATES, filter=user_filter)
        return [(d.metadata.get("parent_id"), d.page_content) for d in docs]

    def keyword_search(query: str) -> list[tuple[str, str]]:
        text_query = TextQuery(
            text=query,
            text_field_name="text",
            filter_expression=user_filter,
            num_results=CANDIDATES,
            return_fields=["text", "parent_id"]
        )

        try:
            rows = vector_store.index.query(text_query)
        except:
            return []

        return [(row.get("parent_id"), row.get("text")) for row in rows]

    def rereank(query: str, keys: list[tuple[str, str]]) -> list[tuple[str, str]]:
        scores = list(reranker.rerank(query, [text for _, text in keys]))
        ranked = sorted(zip(scores, keys), reverse=True)
        return [key for _, key in ranked]

    @tool
    async def search_documents(query: str) -> str:
        """Search the user's uploaded documents. Use it when the question is about the
        user's files, notes, contracts, reports or other uploaded documents. It returns
        the best matching sections, each with its file name.

        Args:
            query: What to search for, in plain words. Include exact names, numbers or codes.
        """
        dense, keyword = await asyncio.gather(
            asyncio.to_thread(dense_search, query),
            asyncio.to_thread(keyword_search, query)
        )

        fused = [key for key in _rrf(dense, keyword) if key[0]][:RERANK_TOP]

        if not fused:
            return "No Matching Text was found in User Documents"

        best_children = await asyncio.to_thread(rereank, query, fused)

        parent_ids = list(dict.fromkeys(pid for pid, _ in best_children))[:RESULT_PARENTS]

        async with SessionLocal() as session:
            rows = (await session.execute(
                select(ParentChunk, Document.filename)
                .join(Document, Document.id == ParentChunk.document_id)
                .where(ParentChunk.id.in_(parent_ids), ParentChunk.user_id == user_id)
            )).all()

        by_id = {parent.id: (parent, filename) for parent, filename in rows}
        sections = [by_id[pid] for pid in parent_ids if pid in by_id]
        if not sections:
            return "No matching text was found in the user's documents."

        return "\n\n---\n\n".join(
            f"[{filename}, section {parent.position + 1}]\n{parent.text}"
            for parent, filename in sections
        )

    return search_documents


# ---------------- web research tools ----------------

SNIPPET_CHARS = 300        # search snippets stay short so the model reads real pages
PAGE_CHARS = 6000          # one extracted page
CRAWL_PAGE_CHARS = 2500    # each page of a crawl
CRAWL_PAGE_LIMIT = 5       # pages per crawl


@functools.cache
def _tavily() -> AsyncTavilyClient:
    if not settings.tavily_api_key:
        raise RuntimeError("TAVILY_API_KEY is not set, so web tools are not available.")
    return AsyncTavilyClient(api_key=settings.tavily_api_key)


def _clip(text: str | None, limit: int) -> str:
    text = (text or "").strip()
    return text if len(text) <= limit else text[:limit] + "\n[...cut...]"


@tool
async def web_search(query: str) -> str:
    """Search the web. It returns a list of pages: title, URL and a short snippet.
    Snippets are only previews. To learn what a page says, read it with url_extract.

    Args:
        query: What to search for, in plain words.
    """
    response = await _tavily().search(query, max_results=6)
    results = response.get("results") or []
    if not results:
        return "No results."
    return "\n\n".join(
        f"{i}. {r.get('title', '(no title)')}\n   URL: {r.get('url')}\n   Snippet: {_clip(r.get('content'), SNIPPET_CHARS)}"
        for i, r in enumerate(results, 1)
    )


@tool
async def url_extract(urls: list[str]) -> str:
    """Read web pages. It fetches each URL and returns the text on the page.
    Use it after web_search on the 2-4 most relevant results, to get facts from
    the source instead of the snippet.

    Args:
        urls: One to five full URLs (https://...) to read.
    """
    response = await _tavily().extract(urls[:5], format="markdown")
    parts = [
        f"=== {r.get('url')} ===\n{_clip(r.get('raw_content'), PAGE_CHARS)}"
        for r in response.get("results") or []
    ]
    parts += [
        f"=== {r.get('url')} ===\nCould not read this page: {r.get('error', 'unknown error')}"
        for r in response.get("failed_results") or []
    ]
    return "\n\n".join(parts) or "No pages could be read."


@tool
async def url_crawl(url: str, instructions: str = "") -> str:
    """Explore a website. It starts at the URL, follows its links and returns the
    text of up to 5 pages on that site. Use it when the answer is spread over
    several pages of one site, such as documentation, a pricing area or a blog.

    Args:
        url: The full URL (https://...) to start from.
        instructions: Optional. What to look for, so the crawl picks the right pages.
    """
    response = await _tavily().crawl(
        url,
        max_depth=2,
        limit=CRAWL_PAGE_LIMIT,
        instructions=instructions or None,
        format="markdown",
    )
    results = response.get("results") or []
    if not results:
        return "The crawl found no pages."
    return "\n\n".join(
        f"=== {r.get('url')} ===\n{_clip(r.get('raw_content'), CRAWL_PAGE_CHARS)}"
        for r in results[:CRAWL_PAGE_LIMIT]
    )

