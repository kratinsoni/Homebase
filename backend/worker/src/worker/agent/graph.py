import asyncio
from typing import Annotated

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import BaseTool, tool
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.types import interrupt

from worker.tools.mcp.manager import MCPManager

SYSTEM = SystemMessage(
    "You are Homebase, an assistant that does tasks for the user. "
    "Use the tools to get facts. Work only inside the user's workspace. "
    "When user asks for doing some sort of research or finding. Always use the research tool"
)

SYSTEM_RESEARCH = SystemMessage(
    "You are a research assistant that works for another agent. Work in these steps:\n"
    "1. Search: call web_search to find pages about the task. You may search more than once "
    "with different words.\n"
    "2. Read: search snippets are only previews and are often wrong or out of date. Pick the "
    "2-4 most relevant URLs and read them with url_extract. Base your answer on what the "
    "pages say, not on the snippets.\n"
    "3. Go deeper when needed: if the answer is spread over several pages of one site "
    "(documentation, pricing, a blog), use url_crawl on that site.\n"
    "4. Answer: write a complete summary of what you found. Give the key facts, note where "
    "sources disagree, and list the URLs you used as sources.\n"
    "You can call several tools at once. Do not ask questions: the other agent cannot answer them."
)

READ_PAGES_NUDGE = (
    "You have not read any pages yet, only search snippets. Before you answer, call "
    "url_extract on the most relevant URLs from your searches."
)

FINAL_SUMMARY = (
    "You have used all your tool calls. Do not call tools now. Write your summary from "
    "what you found so far, list the URLs you used, and say what you could not confirm."
)

RISKY_TOOLS = {"write_file"}
RESEARCH_MAX_ROUNDS = 6                                  # tool rounds before the forced summary
RESEARCH_RECURSION_LIMIT = 2 * RESEARCH_MAX_ROUNDS + 6   # safety net only; the budget ends the run first
PAGE_TOOLS = {"url_extract", "url_crawl"}


def merge_dicts(old: dict | None, new: dict) -> dict:
    return {**(old or {}), **new}


class AgentState(MessagesState):
    approvals: Annotated[dict[str, bool], merge_dicts]


# ---------------- the research sub-agent ----------------

def build_research_graph(model: BaseChatModel, research_tools: list[BaseTool]):
    by_name = {t.name: t for t in research_tools}
    model_with_tools = model.bind_tools(research_tools)

    async def agent_node(state: MessagesState):
        messages = state["messages"]
        calls = [c for m in messages if isinstance(m, AIMessage) for c in m.tool_calls]
        rounds = sum(1 for m in messages if isinstance(m, AIMessage) and m.tool_calls)

        if rounds >= RESEARCH_MAX_ROUNDS:
            # Out of budget: summarise now, instead of hitting the recursion limit and losing
            # everything found so far. Tools stay bound because some providers reject a history
            # with tool calls but no tool definitions; any new tool call is dropped.
            response = await model_with_tools.ainvoke(
                [SYSTEM_RESEARCH] + messages + [HumanMessage(FINAL_SUMMARY)]
            )
            return {"messages": [AIMessage(response.text or "The research ran out of steps before finding an answer.")]}

        response = await model_with_tools.ainvoke([SYSTEM_RESEARCH] + messages)

        nudged = any(isinstance(m, HumanMessage) and m.text == READ_PAGES_NUDGE for m in messages)
        read_pages = any(c["name"] in PAGE_TOOLS for c in calls)
        if not response.tool_calls and calls and not read_pages and not nudged:
            # It searched but wants to answer from snippets alone: send it back once to read pages.
            return {"messages": [response, HumanMessage(READ_PAGES_NUDGE)]}
        return {"messages": [response]}

    async def tools_node(state: MessagesState):
        calls = state["messages"][-1].tool_calls

        async def run(call):
            t = by_name.get(call["name"])
            try:
                result = await t.ainvoke(call["args"]) if t else f"Error: unknown tool {call['name']}"
            except Exception as e:
                result = f"Error: {e}"
            return ToolMessage(content=str(result), tool_call_id=call["id"], name=call["name"])

        # Run calls in parallel: reading several pages one by one is slow.
        return {"messages": list(await asyncio.gather(*(run(c) for c in calls)))}

    def route(state: MessagesState):
        last = state["messages"][-1]
        if isinstance(last, HumanMessage):      # the read-pages nudge
            return "agent"
        return "tools" if last.tool_calls else END

    graph = StateGraph(MessagesState)
    graph.add_node("agent", agent_node)
    graph.add_node("tools", tools_node)
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", route, ["tools", "agent", END])
    graph.add_edge("tools", "agent")
    return graph.compile()          # no checkpointer: each research run is temporary


def make_research_tool(model: BaseChatModel, research_tools: list[BaseTool]) -> BaseTool:
    researcher = build_research_graph(model, research_tools)

    @tool
    async def research(task: str) -> str:
        """Give a research task to a research assistant. Use it for questions that need
        several searches. It returns a short summary of what it found, with sources.

        Args:
            task: A complete description of what to find out. The assistant cannot see
                the chat, so include every detail that it needs.
        """
        try:
            result = await researcher.ainvoke(
                {"messages": [{"role": "user", "content": task}]},
                {"recursion_limit": RESEARCH_RECURSION_LIMIT},
            )
        except Exception as e:
            return f"The research could not finish: {e}"
        return result["messages"][-1].text or "The research found nothing useful."

    return research


# ---------------- the main agent ----------------

def build_graph(
    model: BaseChatModel,
    tools: MCPManager,
    checkpointer=None,
    local_tools: list[BaseTool] | None = None,
    extra_risky: set[str] | None = None,
    desktop_tools: list[BaseTool] | None = None,
):
    risky_tools = RISKY_TOOLS | set(extra_risky or ())
    local = {t.name: t for t in (local_tools or [])}
    desktop = {t.name: t for t in (desktop_tools or [])}
    model_with_tools = model.bind_tools(tools.schemas + list(local.values()) + list(desktop.values()))

    async def agent_node(state: AgentState):
        response = await model_with_tools.ainvoke([SYSTEM] + state["messages"])
        return {"messages": [response]}

    async def tools_node(state: AgentState):
        approvals = state.get("approvals") or {}
        results = []
        for call in state["messages"][-1].tool_calls:
            if call["name"] in risky_tools and not approvals.get(call["id"]):
                result = "The user rejected this action. Do not try it again unless the user asks."
            else:
                try:
                    if call["name"] in local:
                        result = await local[call["name"]].ainvoke(call["args"])
                    elif call["name"] in desktop:
                        result = await desktop[call["name"]].ainvoke(call["args"])
                    else:
                        result = await tools.call(call["name"], call["args"])
                except Exception as e:
                    result = f"Error: {e}"
            results.append(ToolMessage(content=result, tool_call_id=call["id"], name=call["name"]))
        return {"messages": results}

    def route(state: AgentState):
        calls = state["messages"][-1].tool_calls 
        if not calls:
            return END
        if any(c["name"] in risky_tools for c in calls):
            return "approval"
        return "tools"

    def approval_node(state: AgentState):
        calls = [c for c in state["messages"][-1].tool_calls if c["name"] in risky_tools]
        decision = interrupt({
            "calls": [{"id": c["id"], "name": c["name"], "args": c["args"]} for c in calls]
        })
        approved = bool(decision.get("approved"))
        return {"approvals": {c["id"]: approved for c in calls}}

    graph = StateGraph(AgentState)
    graph.add_node("agent", agent_node)
    graph.add_node("tools", tools_node)
    graph.add_node("approval", approval_node)
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", route, ["tools", "approval", END])
    graph.add_edge("tools", "agent")
    graph.add_edge("approval", "tools")
    return graph.compile(checkpointer=checkpointer)