import os
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

DATABASE_URL = os.getenv('DATABASE_URL', 'sqlite:///./pipelab.db')
engine = create_engine(DATABASE_URL, connect_args=({'check_same_thread': False} if DATABASE_URL.startswith('sqlite') else {}))
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)

class Base(DeclarativeBase):
    pass


# Columns added after the first release. create_all() creates missing tables but
# never alters existing ones, so add these in place (additive, idempotent).
ADDED_COLUMNS = {
    'projects': {'seq': "INTEGER NOT NULL DEFAULT 0"},
    'project_components': {'revision': "INTEGER NOT NULL DEFAULT 1", 'origin': "JSON"},
}


def migrate() -> None:
    inspector = inspect(engine)
    with engine.begin() as connection:
        for table, columns in ADDED_COLUMNS.items():
            if not inspector.has_table(table):
                continue
            existing = {column['name'] for column in inspector.get_columns(table)}
            for name, ddl in columns.items():
                if name not in existing:
                    connection.execute(text(f'ALTER TABLE {table} ADD COLUMN {name} {ddl}'))
