import asyncio
import functools

from langchain_core.tools import BaseTool, tool
from redisvl.query.filter import Tag
from sqlalchemy import select

from tavily import AsyncTavilyClient

from worker.config.settings import settings
from worker.db.session import SessionLocal


from worker.db.models import Document, ParentChunk


def make_search_documents(vector_store, user_id: str) -> BaseTool:
    @tool
    async def search_documents(query: str) -> str:
        """Search the user's uploaded documents. Use it when the question is about the
        user's files, notes, contracts, reports or other uploaded documents. It returns
        the best matching sections, each with its file name.

        Args:
            query: What to search for, in plain words.
        """
        hits = await asyncio.to_thread(
            vector_store.similarity_search,
            query,
            k=12,
            filter=Tag("user_id") == user_id,      # from the factory, never from the model
        )
        # The best parents first, no duplicates. Skip hits without a parent_id.
        parent_ids = list(dict.fromkeys(
            pid for d in hits if (pid := d.metadata.get("parent_id"))
        ))[:4]
        if not parent_ids:
            return "No matching text was found in the user's documents."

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
