"""Services the agent works with, built over one shared connection."""

import sqlite3
from dataclasses import dataclass

from app.access import AccessService
from app.agent.conversations import ConversationStore
from app.audit import AuditLog
from app.clock import Clock
from app.drafts import DraftService
from app.publication import PublicationService
from app.sources.materials import MaterialsStore
from app.sources.schedule import ScheduleSource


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


def build_deps(conn: sqlite3.Connection, clock: Clock) -> AgentDeps:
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
    )
