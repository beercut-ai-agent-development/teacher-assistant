"""Services the agent works with, built over one shared connection."""

import sqlite3
from dataclasses import dataclass

from app.access import AccessService
from app.agent.conversations import ConversationStore
from app.audit import AuditLog
from app.clock import Clock
from app.drafts import DraftService
from app.files import FileStore
from app.publication import PublicationService
from app.sources.materials import MaterialsStore
from app.sources.schedule import ScheduleSource
from app.submissions import SubmissionStore


@dataclass
class AgentDeps:
    conn: sqlite3.Connection
    clock: Clock
    access: AccessService
    audit: AuditLog
    schedule: ScheduleSource
    materials: MaterialsStore
    drafts: DraftService
    publication: PublicationService
    conversations: ConversationStore
    submissions: SubmissionStore
    files: FileStore
    public_base_url: str = ""  # origin of the links written into files; empty: relative links


def build_deps(conn: sqlite3.Connection, clock: Clock, *, public_base_url: str = "") -> AgentDeps:
    access = AccessService(conn)
    drafts = DraftService(conn, clock, access)
    return AgentDeps(
        conn=conn,
        clock=clock,
        access=access,
        audit=AuditLog(conn, clock),
        schedule=ScheduleSource(conn, access),
        materials=MaterialsStore(conn, clock),
        drafts=drafts,
        publication=PublicationService(conn, clock, access, drafts),
        conversations=ConversationStore(conn, clock),
        submissions=SubmissionStore(conn, clock),
        files=FileStore(conn, clock),
        public_base_url=public_base_url,
    )
