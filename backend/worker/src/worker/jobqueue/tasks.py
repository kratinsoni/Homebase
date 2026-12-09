import asyncio
from pathlib import Path
from typing import List

from langchain_core.messages import AIMessageChunk, AIMessage, ToolMessage, HumanMessage
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.types import Command
from sqlalchemy.ext.asyncio import AsyncSession
from taskiq import Context, TaskiqDepends, TaskiqEvents, TaskiqState
from taskiq_redis import RedisAsyncResultBackend, RedisStreamBroker

from worker.agent.graph import build_graph, make_research_tool
from worker.agent.title import generate_title
from worker.config.settings import settings
from worker.events import EventPublisher
from worker.llm.chat_model import build_chat_model
from worker.tools.builtin.desktop_tools import create_desktop_tools, DESKTOP_RISKY_TOOLS
from worker.tools.mcp.manager import DEFAULT_SERVERS, MCPManager
import aiosqlite
from worker.llm.profiles import get_model_profile
from worker.db.session import SessionLocal
from worker.db.models import Message, Approval, Document, Conversation, ParentChunk, Device
from redis.asyncio import Redis
from redisvl.query.filter import Tag
from sqlalchemy import select, update, delete
from worker.documents import document_path
from worker.rag.extract import extract_text
from worker.rag.store import build_vector_store
from worker.tools.builtin.local_tools import make_search_documents, web_search, url_extract, url_crawl

from langchain_text_splitters import RecursiveCharacterTextSplitter

from fastembed.rerank.cross_encoder import TextCrossEncoder

splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=150)


broker = RedisStreamBroker(settings.redis_url).with_result_backend(RedisAsyncResultBackend(redis_url=settings.redis_url))

@broker.on_event(TaskiqEvents.WORKER_STARTUP)
async def startup(state: TaskiqState):
    # redis-py 8 defaults socket_timeout to 5s; desktop tools block on BLPOP for up to 120s.
    state.redis = Redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=180)
    state.vector_store = build_vector_store()
    state.reranker = TextCrossEncoder(
        model_name="Xenova/ms-marco-MiniLM-L-6-v2",
        cache_dir=settings.model_cache_dir
    )

    if settings.database_url:
        from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
        from psycopg.rows import dict_row
        from psycopg_pool import AsyncConnectionPool

        state.pool = AsyncConnectionPool(
            settings.database_url,
            max_size=10,
            open=False,
            kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
        )

        await state.pool.open()
        state.checkpointer = AsyncPostgresSaver(state.pool)
        await state.checkpointer.setup()
        state.close_db = state.pool.close
    else:
        # SQLite (your Windows PC)
        data_dir = Path(settings.data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        db = await aiosqlite.connect(data_dir / "checkpoints.db")
        state.checkpointer = AsyncSqliteSaver(db)
        state.close_db = db.close

async def execute_graph(user_id: str, conversation_id: str, graph_input, context: Context = TaskiqDepends()) -> str:
    events = EventPublisher(conversation_id, context.state.redis, task_id=context.message.task_id)
    await events.emit("status", state="running")
    tools = MCPManager(DEFAULT_SERVERS)
    extra_risky_tools = ["write_file"]
    try:
        await tools.start()
        profile = await get_model_profile(user_id)
        model = build_chat_model(profile)
        research_tools = [web_search, url_extract, url_crawl]
        research_tool = make_research_tool(model, research_tools)
        search_tool = make_search_documents(context.state.vector_store, context.state.reranker, user_id)
        desktop_tools = []
        async with SessionLocal() as session:
            device = await session.scalar(select(Device).where(Device.user_id == user_id))
            if device:
                desktop_tools = create_desktop_tools(context.state.redis, device.id)
                extra_risky_tools.extend(DESKTOP_RISKY_TOOLS)

        app = build_graph(model, tools, checkpointer=context.state.checkpointer, local_tools=[search_tool, research_tool], extra_risky=extra_risky_tools, desktop_tools=desktop_tools)

        config = {
            "configurable": {"thread_id": conversation_id},
            "recursion_limit": settings.recursion_limit,
        }

        async for chunk in app.astream(graph_input, config, stream_mode=["messages", "updates"], version="v2", durability="sync"):
            if chunk["type"] == "messages":
                message, metadata = chunk["data"]

                if metadata.get("langgraph_node") == "agent" and isinstance(message, AIMessageChunk):
                    text = message.text
                    if text:
                        await events.emit("token", text=text)
            elif chunk["type"] == "updates":
                for node, update in chunk["data"].items():
                    print("UPDATE from node:", node, flush=True)
                    if not isinstance(update, dict):
                        continue  # for example "__interrupt__": a tuple of Interrupt objects
                    for msg in update.get("messages", []):
                        if isinstance(msg, AIMessage):
                            for call in msg.tool_calls:
                                await events.emit("tool_call", name=call["name"], arguments=call["args"])
                        elif isinstance(msg, ToolMessage):
                            await events.emit("tool_result", name=msg.name, preview=str(msg.content)[:200])

        state = await app.aget_state(config)

        interrupts = [i for task in state.tasks for i in task.interrupts]
        if interrupts:
            payload = interrupts[0].value

            async with SessionLocal() as session:
                approval = Approval(
                    conversation_id=conversation_id,
                    user_id=user_id,
                    task_id=context.message.task_id,
                    payload=payload
                )

                session.add(approval)
                await session.commit()


            await events.emit("approval_required", approval_id=approval.id, **payload)
            await events.emit("done", state="waiting_approval")
            return ""

        messages = state.values["messages"]
        reply = messages[-1].text or ""

        async with SessionLocal() as session:
            session.add(Message(
                conversation_id=conversation_id,
                role="assistant",
                task_id=context.message.task_id,
                content=reply,
            ))
            await session.commit()

        await events.emit("message", content=reply)

        human_messages = [m for m in messages if isinstance(m, HumanMessage)]

        if len(human_messages) == 1:
            try:
                title = await generate_title(model, human_messages[0].text, reply)
                if title:
                    async with SessionLocal() as session:
                        conversation = await session.get(Conversation, conversation_id)
                        if conversation:
                            conversation.title = title
                            await session.commit()
                        await events.emit("title", title=title)
            except Exception as e:
                print(f"Title generation failed: {e}", flush=True)

        await events.emit("done", state="completed")
        return reply

    except Exception as e:
        await events.emit("error", content=str(e))
        await events.emit("done", state="failed")
        raise

    finally:
        await tools.close()

@broker.task
async def run_agent(user_id: str, conversation_id: str, text: str, context: Context = TaskiqDepends()) -> str:
    return await execute_graph(
        user_id, conversation_id, {"messages": [{"role": "user", "content": text}]}, context
    )


@broker.task
async def resume_agent(user_id: str, conversation_id: str, approved: bool, context: Context = TaskiqDepends()) -> str:
    return await execute_graph(
        user_id, conversation_id, Command(resume={"approved": approved}), context
    )

@broker.on_event(TaskiqEvents.WORKER_SHUTDOWN)
async def shutdown(state: TaskiqState):
    close_db = getattr(state, "close_db", None)
    if close_db:
        await close_db()
    redis = getattr(state, "redis", None)
    if redis:
        await redis.aclose()


parent_splitter = RecursiveCharacterTextSplitter(chunk_size=2400, chunk_overlap=200)
child_splitter = RecursiveCharacterTextSplitter(chunk_size=400, chunk_overlap=50)


async def _delete_parents(document_id: str) -> None:
    async with SessionLocal() as session:
        await session.execute(delete(ParentChunk).where(ParentChunk.document_id == document_id))
        await session.commit()


@broker.task
async def ingest_document(document_id: str, context: Context = TaskiqDepends()) -> int:
    store = context.state.vector_store

    async with SessionLocal() as session:
        doc = await session.get(Document, document_id)
        if doc is None:
            return 0
        user_id, filename = doc.user_id, doc.filename

        try:
            text = await asyncio.to_thread(extract_text, document_path(user_id, document_id, filename))

            # Idempotent: remove the results of an earlier run of this job
            await _delete_vectors(store, document_id)
            await session.execute(delete(ParentChunk).where(ParentChunk.document_id == document_id))

            children, metadatas = [], []
            for pos, parent_text in enumerate(parent_splitter.split_text(text)):
                if not parent_text.strip():
                    continue
                parent = ParentChunk(document_id=document_id, user_id=user_id, position=pos, text=parent_text)
                session.add(parent)
                await session.flush()                      # gives parent.id
                for child in child_splitter.split_text(parent_text):
                    if child.strip():
                        children.append(child)
                        metadatas.append({
                            "user_id": user_id,
                            "document_id": document_id,
                            "filename": filename,
                            "parent_id": parent.id,
                        })

            if not children:
                raise ValueError("No text found. Scanned PDFs (images only) are not supported yet.")

            await asyncio.to_thread(store.add_texts, children, metadatas)

            doc.status = "ready"
            doc.chunk_count = len(children)
            doc.error = None
            await session.commit()                         # one commit for all the work
            return len(children)

        except Exception as e:
            await session.rollback()                       # the session may be broken after a failed flush

    # Clean up with fresh sessions, so a broken session cannot block this
    await _delete_vectors(store, document_id)
    await _delete_parents(document_id)
    async with SessionLocal() as session:
        await session.execute(
            update(Document)
            .where(Document.id == document_id)             # 0 rows if the user deleted the document
            .values(status="failed", error=str(e)[:500], chunk_count=0)
        )
        await session.commit()
    return 0

async def _delete_vectors(vector_store, document_id: str) -> int:
    result = await asyncio.to_thread(vector_store.delete_by_filter, Tag("document_id") == document_id)
    return result.processed


@broker.task
async def delete_document_vectors(document_id: str, context: Context = TaskiqDepends()) -> int:
    """Remove a deleted document's chunks, so the agent can no longer find them."""
    return await _delete_vectors(context.state.vector_store, document_id)
