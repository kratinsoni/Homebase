from langchain_community import embeddings
from langchain_community.embeddings import FastEmbedEmbeddings
from langchain_redis import RedisVectorStore, RedisConfig

from worker.config.settings import settings

INDEX_NAME="homebase_docs"

def build_vector_store() -> RedisVectorStore:
    embeddings = FastEmbedEmbeddings(
        model_name="BAAI/bge-small-en-v1.5",
        cache_dir=settings.model_cache_dir,
    )

    config = RedisConfig(
        index_name=INDEX_NAME,
        redis_url=settings.redis_url,
        metadata_schema=[
            {"name": "user_id", "type": "tag"},
            {"name": "document_id", "type": "tag"},
            {"name": "filename", "type": "text"},
        ],
    )

    return RedisVectorStore(embeddings=embeddings, config=config)