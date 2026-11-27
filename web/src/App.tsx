import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Markdown from "react-markdown";
import { ApiError, clock, dateTime, errorText, request } from "./api";
import type { Draft, Flags, Journal, Lesson, Preview, Reply, Section, Session, Source } from "./api";
import { Drafts, Materials, Coursework } from "./Workspace";

type Page = "chat" | "drafts" | "materials" | "journal";
type Message = { text: string; reply?: Reply };
const pages: Record<Page, string> = { chat: "Диалог", drafts: "Черновики", materials: "Материалы", journal: "Журнал публикаций" };
const flagsOff = { schedule_down: false, materials_down: false };

export function App() {
  const [session, setSession] = useState<Session>();
  const [reset, setReset] = useState(false);
  return session
    ? <Workspace session={session} signOut={(wasReset = false) => { setReset(wasReset); setSession(undefined); }} />
    : <Login onLogin={setSession} reset={reset} />;
}

function Login({ onLogin, reset }: { onLogin: (session: Session) => void; reset: boolean }) {
  const [role, setRole] = useState("teacher-demo");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onLogin(await request<Session>("/auth/demo-login", undefined, "POST", { teacher_id: role, access_code: code }));
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <main className="login">
    <div className="login-intro"><Brand /><h1>Помощник<br />преподавателя</h1>
      <p>Расписание, материалы курсов и подготовка занятий в одном рабочем пространстве.</p></div>
    <form className="panel login-form" onSubmit={submit}>
      <h2>Вход на демо-стенд</h2>
      {reset && <p role="status">Демо-данные сброшены. Войдите снова.</p>}
      <label>Демо-роль<select value={role} onChange={event => setRole(event.target.value)}>
        <option value="teacher-demo">Преподаватель</option><option value="teacher-guest">Гость без права публикации</option>
      </select></label>
      <label>Код доступа<input type="password" value={code} onChange={event => setCode(event.target.value)} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? "Вход…" : "Войти"}</button>
    </form>
  </main>;
}

function Brand() { return <span className="brand" aria-hidden="true">✳</span>; }

function Workspace({ session, signOut }: { session: Session; signOut: (reset?: boolean) => void }) {
  const [page, setPage] = useState<Page>("chat");
  const [conversation, setConversation] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState("");
  const [lessons, setLessons] = useState<Lesson[]>();
  const [scheduleError, setScheduleError] = useState("");
  const [now, setNow] = useState("");
  const [flags, setFlags] = useState<Flags>(flagsOff);
  const [journal, setJournal] = useState<Journal>();
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState<Preview>();
  const [source, setSource] = useState<{ ref: Source; section?: Section; error?: string }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const token = session.token;

  async function loadSchedule() {
    setScheduleError("");
    try { setLessons((await request<{ lessons: Lesson[] }>("/schedule?period=today", token)).lessons); }
    catch (error) { setScheduleError(errorText(error)); }
  }

  useEffect(() => {
    void loadSchedule();
    void request<{ now: string }>("/health").then(data => setNow(data.now)).catch(() => {});
    void request<{ flags: Flags }>("/demo/flags", token, "POST", {}).then(data => setFlags(data.flags)).catch(() => {});
  }, [token]);

  async function run(label: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try { await action(); }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) signOut();
      else setError(errorText(error));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  async function openSource(ref: Source) {
    setSource({ ref });
    try {
      const section = await request<Section>("/sources?anchor=" + encodeURIComponent(ref.anchor), token);
      setSource(current => current?.ref === ref ? { ref, section } : current);
    } catch (error) {
      setSource(current => current?.ref === ref ? { ref, error: errorText(error) } : current);
    }
  }

  async function loadDraft(id: string) { setDraft(await request<Draft>("/drafts/" + id, token)); }
  async function loadJournal() { setJournal(await request<Journal>("/publications", token)); }

  function go(next: Page) {
    setPage(next);
    setError("");
    if (next === "journal") void run("Загружаем журнал…", loadJournal);
  }

  function send(text: string) {
    if (!text.trim()) return;
    void run("Готовим ответ…", async () => {
      const reply = await request<Reply>("/chat", token, "POST", { conversation_id: conversation, text });
      setPrompt("");
      setConversation(reply.conversation_id);
      setMessages(previous => [...previous, { text }, { text: reply.text, reply }]);
      if (reply.preview) setPreview(reply.preview);
      if (reply.publication) {
        setPreview(current => current && current.id === reply.publication?.preview_id ? { ...current, status: "confirmed" } : current);
      }
    });
  }

  function decide(action: "confirm" | "cancel") {
    if (!preview) return;
    const target = preview;
    void run(action === "confirm" ? "Подтверждаем…" : "Отменяем…", async () => {
      try {
        if (action === "confirm") {
          const result = await request<{ created: boolean }>("/previews/" + target.id + "/confirm", token, "POST");
          setPreview({ ...target, status: "confirmed" });
          setNotice(result.created ? "Публикация добавлена в журнал." : "Эта версия уже опубликована.");
          if (page === "journal") await loadJournal();
        } else {
          setPreview(await request<Preview>("/previews/" + target.id + "/cancel", token, "POST"));
          setNotice("Публикация отменена.");
        }
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "stale_confirmation") throw error;
        setPreview(undefined);
        setPage("drafts");
        await loadDraft(target.draft_id);
        setNotice("Версия устарела. Открыта актуальная версия черновика.");
      }
    });
  }

  function setFlag(key: keyof Flags) {
    void run("Обновляем состояние источников…", async () => {
      const result = await request<{ flags: Flags }>("/demo/flags", token, "POST", { [key]: !flags[key] });
      setFlags(result.flags);
      if (key === "schedule_down") await loadSchedule();
    });
  }

  return <div className="shell">
    <header className="topbar">
      <div className="identity"><Brand /><strong>Помощник преподавателя</strong></div>
      <div className="account"><span>{session.teacher.name}</span><button onClick={() => signOut()} disabled={!!busy}>Выйти</button></div>
    </header>
    <div className="layout">
      <aside className="sidebar">
        <nav aria-label="Разделы">{(Object.keys(pages) as Page[]).map(key =>
          <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => go(key)} disabled={!!busy}>{pages[key]}</button>)}</nav>
        <section className="schedule">
          <h2>Сегодня</h2>
          {now && <p className="muted">{dateTime.format(new Date(now))} · Якутск</p>}
          {scheduleError ? <p role="alert" className="error">Расписание недоступно. {scheduleError}</p>
            : !lessons ? <p>Загрузка расписания…</p>
            : lessons.length === 0 ? <p>Занятий нет.</p>
            : lessons.map(lesson => <article className="lesson" key={lesson.id}>
              <time>{clock.format(new Date(lesson.starts_at))}–{clock.format(new Date(lesson.ends_at))}</time>
              <strong>{lesson.course_title}</strong><span>{lesson.topic}</span>
              <small>{lesson.group_id} · {lesson.room}</small></article>)}
        </section>
        <details className="demo"><summary>Управление демо</summary>
          <button aria-pressed={flags.schedule_down} onClick={() => setFlag("schedule_down")} disabled={!!busy}>Сбой расписания: {flags.schedule_down ? "вкл." : "выкл."}</button>
          <button aria-pressed={flags.materials_down} onClick={() => setFlag("materials_down")} disabled={!!busy}>Сбой материалов: {flags.materials_down ? "вкл." : "выкл."}</button>
          <button disabled={!!busy} onClick={() => {
            if (window.confirm("Сбросить демо-данные? Черновики, публикации и все сеансы стенда будут удалены.")) {
              void run("Сбрасываем демо…", async () => { await request("/demo/reset", token, "POST"); signOut(true); });
            }
          }}>Сбросить демо</button>
        </details>
      </aside>
      <main className="workspace">
        <div className="page-heading"><h1>{pages[page]}</h1>
          {page === "chat" && messages.length > 0 && <button disabled={!!busy} onClick={() => { setConversation(undefined); setMessages([]); setPrompt(""); }}>Новый диалог</button>}
        </div>
        {error && <p role="alert" className="error banner">{error}</p>}
        {notice && <p role="status" className="banner">{notice}</p>}
        {busy && <p role="status" className="muted">{busy}</p>}
        {page === "chat" && <>
          <div className="messages">
            {!messages.length && <section className="panel welcome"><h2>С чего начнём?</h2>
              <p>Спросите о расписании, материалах курса или попросите подготовить занятие.</p>
              <div className="actions">{["Что у меня сегодня?", "Что сдавать по JOIN?"].map(text =>
                <button key={text} disabled={!!busy} onClick={() => send(text)}>{text}</button>)}</div>
            </section>}
            {messages.map(({ text, reply }, index) => <article key={index} className={reply ? "panel message" : "user-message"}>
              <strong>{reply ? "Помощник" : "Вы"}</strong>
              {reply ? <ReplyText reply={reply} openSource={openSource} /> : <p className="plain">{text}</p>}
              {reply?.draft_id && <button disabled={!!busy} onClick={() => void run("Открываем черновик…", async () => {
                await loadDraft(reply.draft_id!); setPage("drafts");
              })}>Открыть черновик</button>}
              {reply?.preview && <button disabled={!!busy} onClick={() => void run("Открываем предпросмотр…", async () => {
                setPreview(await request<Preview>("/previews/" + reply.preview!.id, token));
              })}>Открыть предпросмотр v{reply.preview.version}</button>}
              {reply?.file && <button disabled={!!busy} onClick={() => void run("Скачиваем презентацию…", () => downloadPptx(reply.file!.file_id, token))}>Скачать PPTX</button>}
            </article>)}
          </div>
          <form className="panel composer" onSubmit={event => { event.preventDefault(); send(prompt); }}>
            <label htmlFor="prompt">Сообщение помощнику</label>
            <textarea id="prompt" rows={3} maxLength={4000} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Например, подготовь занятие по JOIN для ИС-21" />
            <button className="primary" disabled={!!busy || !prompt.trim()}>Отправить</button>
          </form>
          <Coursework token={token} courses={session.courses} run={run} busy={!!busy} openDraft={async id => { await loadDraft(id); setPage("drafts"); }} />
        </>}
        {page === "drafts" && <Drafts token={token} courses={session.courses} selected={draft} setSelected={setDraft}
          loadDraft={loadDraft} run={run} busy={!!busy} setPreview={setPreview} openSource={openSource} />}
        {page === "materials" && <Materials token={token} courses={session.courses} run={run} busy={!!busy} setNotice={setNotice} />}
        {page === "journal" && <section className="panel">
          <h2>Записей: {journal?.total ?? "—"}</h2>
          <button disabled={!!busy} onClick={() => void run("Обновляем журнал…", loadJournal)}>Обновить</button>
          {journal?.total === 0 && <p>Публикаций пока нет.</p>}
          {journal?.publications.map(item => <details key={item.id} className="publication"><summary>{item.title}</summary>
            <p>{session.courses.find(course => course.id === item.course_id)?.title ?? item.course_id} · {item.group_id} · версия {item.version}</p>
            <p>Опубликовано {dateTime.format(new Date(item.published_at))}. Срок: {item.deadline ? dateTime.format(new Date(item.deadline)) : "без срока"}</p>
            <div className="plain">{item.body}</div><small>{item.id}</small>
          </details>)}
        </section>}
      </main>
    </div>
    {preview && <Panel title="Предпросмотр публикации" close={() => setPreview(undefined)}>
      <p className="tag">Версия {preview.version} · {previewStatus[preview.status]}</p>
      <h3>{preview.title}</h3><p>{preview.course_title} · {preview.group_id}</p>
      <p>Срок: {preview.deadline ? dateTime.format(new Date(preview.deadline)) + " (Якутск)" : "без срока"}</p>
      <div className="preview-body plain">{preview.body}</div>
      {preview.status === "pending" && <div className="actions">
        <button className="primary" disabled={!!busy} onClick={() => decide("confirm")}>Подтвердить</button>
        <button disabled={!!busy} onClick={() => decide("cancel")}>Отменить</button>
      </div>}
      {preview.status === "confirmed" && <div className="actions">
        <button disabled={!!busy} onClick={() => decide("confirm")}>Подтвердить повторно</button>
        <button disabled={!!busy} onClick={() => { setPreview(undefined); go("journal"); }}>Открыть журнал</button>
      </div>}
      {(preview.status === "stale" || preview.status === "cancelled") && <div className="actions">
        <button disabled={!!busy} onClick={() => void run("Открываем актуальную версию…", async () => {
          await loadDraft(preview.draft_id); setPreview(undefined); setPage("drafts");
        })}>Открыть актуальную версию</button>
      </div>}
      {error && <p role="alert" className="error">{error}</p>}
    </Panel>}
    {source && <Panel title={source.section?.section_title ?? source.ref.title} close={() => setSource(undefined)}>
      {source.section ? <><p className="muted">{source.section.document_title}</p><Markdown components={safeMarkdown}>{source.section.text}</Markdown></>
        : source.error ? <p role="alert" className="error">{source.error}</p> : <p role="status">Загружаем фрагмент…</p>}
    </Panel>}
  </div>;
}

const previewStatus = { pending: "Ожидает подтверждения", confirmed: "Опубликовано", cancelled: "Отменено", stale: "Версия устарела" };
const safeMarkdown = { a: ({ children }: { children?: ReactNode }) => <span>{children}</span>, img: () => null };

function ReplyText({ reply, openSource }: { reply: Reply; openSource: (source: Source) => void }) {
  const sources = (reply.sources ?? []).map(source => typeof source === "string" ? { anchor: source, title: source } : source);
  let content = reply.text;
  sources.forEach((source, index) => {
    content = content.split("[" + source.anchor + "](" + source.anchor + ")").join("[" + (index + 1) + "]");
  });
  content = content.replace(/\[(\d+)\](?!\()/g, (match, number: string) =>
    sources[Number(number) - 1] ? match + "(#source-" + number + ")" : match);
  return <>
    {reply.status === "llm_unavailable" && <p className="error">Модель недоступна</p>}
    {reply.trace?.some(step => step.status === "unavailable" || step.detail_code === "source_unavailable") && <p className="error">Источник недоступен</p>}
    <Markdown components={{ ...safeMarkdown, a: ({ href, children }) => {
      const index = /^#source-(\d+)$/.exec(href ?? "")?.[1];
      const ref = index ? sources[Number(index) - 1] : sources.find(source => source.anchor === href);
      return ref ? <button className="inline" onClick={() => openSource(ref)}>{children}</button> : <span>{children}</span>;
    } }}>{content}</Markdown>
    {sources.length > 0 && <div className="source-list">{sources.map((source, index) =>
      <button key={source.anchor} onClick={() => openSource(source)}>[{index + 1}] {source.title}</button>)}</div>}
    {!!reply.trace?.length && <details className="trace"><summary>Трасса инструментов · {reply.trace.length}</summary>
      <ol>{reply.trace.map((step, index) => <li key={index}><code>{step.tool}</code> · {step.status}{step.detail_code ? " · " + step.detail_code : ""}</li>)}</ol>
    </details>}
  </>;
}

function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="drawer" aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="drawer-title"><h2>{title}</h2><button onClick={close}>Закрыть</button></div>
    {children}
  </dialog>;
}

async function downloadPptx(fileId: string, token: string) {
  const response = await fetch("/api/files/" + encodeURIComponent(fileId), { headers: { Authorization: "Bearer " + token } });
  if (!response.ok || !response.headers.get("Content-Type")?.includes("presentationml")) {
    throw new Error("Не удалось скачать презентацию.");
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "lesson.pptx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
