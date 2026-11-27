export interface Course { id: string; title: string; can_publish: boolean; groups: string[] }
export interface Session { token: string; teacher: { name: string }; courses: Course[] }
export interface Source { anchor: string; title: string }
export interface Section { anchor: string; document_title: string; section_title: string; text: string }
export interface Lesson {
  id: string; course_title: string; group_id: string; room: string;
  starts_at: string; ends_at: string; topic: string;
}
type DraftKind = "assignment" | "announcement" | "lesson_plan" | "feedback";
export interface DraftContent { title: string; body: string; group_id: string | null; deadline: string | null }
export interface Draft {
  id: string; course_id: string; kind: DraftKind;
  current: DraftContent & { version: number; sources: Source[] };
}
export interface Preview extends DraftContent {
  id: string; draft_id: string; version: number; course_title: string;
  status: "pending" | "confirmed" | "cancelled" | "stale";
}
export interface Publication extends DraftContent {
  id: string; preview_id: string; version: number; course_id: string; published_at: string;
}
export interface Journal { publications: Publication[]; total: number }
export interface DocumentRef { course_id: string; slug: string; title: string }
export interface Material extends DocumentRef { markdown: string }
export interface Flags { schedule_down: boolean; materials_down: boolean }
export interface Reply {
  text: string; conversation_id: string; status: string;
  draft_id: string | null; preview: Preview | null; publication: Publication | null;
  file?: { file_id: string }; sources: (Source | string)[]; trace: { tool: string; status: string; detail_code: string | null }[];
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export async function request<T>(path: string, token?: string, method = "GET", body?: unknown): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", "Bearer " + token);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch("/api" + path, { method, headers, body: JSON.stringify(body) })
    .catch(() => { throw new Error("Нет связи со стендом. Попробуйте снова."); });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data?.error?.code ?? "unavailable",
      data?.error?.message ?? "Стенд вернул неожиданный ответ.");
  }
  return data as T;
}

export const clock = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Yakutsk", hour: "2-digit", minute: "2-digit" });
export const dateTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Yakutsk", dateStyle: "short", timeStyle: "short" });
export function deadlineInput(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Yakutsk", dateStyle: "short", timeStyle: "short",
  }).format(new Date(value)).split(" ");
  return parts.join("T");
}
export function errorText(error: unknown) { return error instanceof Error ? error.message : "Не удалось выполнить действие."; }
