from langchain_core.messages import HumanMessage, SystemMessage

async def generate_title(model, user_text: str, reply: str) -> str:
    response = await model.ainvoke([
        SystemMessage(
            "Write a short title of 3 to 6 words for this chat. "
            "Reply with the title only, with no quotes and no full stop."
        ),
        HumanMessage(f"User: {user_text[:500]}\n\nAssistant: {reply[:500]}"),
    ])

    title = (response.text or "").strip().strip('"').strip()
    return title[:60]