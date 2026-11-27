import { ArrowDownToLine, ArrowRight, ArrowUp, BookOpen, CalendarDays, ChevronDown, ClipboardList, Clock3, FilePenLine, GraduationCap, LoaderCircle, LogOut, MessageSquare, Plus, Settings2, Sparkles } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Markdown from "react-markdown";
import { ApiError, clock, dateTime, errorText, request } from "./api";
import type { Draft, Flags, Journal, Lesson, Preview, Reply, Section, Session, Source } from "./api";
import { Drafts, Materials, Coursework } from "./Workspace";

type Page = "chat" | "drafts" | "materials" | "journal";
type Message = { text: string; reply?: Reply };
const pages: Record<Page, string> = { chat: "Диалог", drafts: "Черновики", materials: "Материалы", journal: "Журнал публикаций" };
const pageIcons = { chat: MessageSquare, drafts: FilePenLine, materials: BookOpen, journal: ClipboardList };
const prompts = [
  { icon: CalendarDays, title: "Моё расписание", detail: "Занятия и аудитории", text: "Что у меня сегодня?", send: true },
  { icon: BookOpen, title: "Найти в материалах", detail: "Ответ со ссылками", text: "Что сдавать по JOIN?", send: true },
  { icon: FilePenLine, title: "Подготовить занятие", detail: "План и задание", text: "Подготовь план занятия и домашнее задание по теме ", send: false },
  { icon: MessageSquare, title: "Написать объявление", detail: "Черновик для группы", text: "Подготовь объявление для группы ", send: false },
];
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
    <Card className="login-card">
      <form className="login-form" onSubmit={submit}>
        <div><h2>Вход на стенд</h2><p className="muted">Выберите роль, чтобы начать работу.</p></div>
        {reset && <Alert><AlertDescription role="status">Демо-данные сброшены. Войдите снова.</AlertDescription></Alert>}
        <Label>Демо-роль<NativeSelect className="w-full" value={role} onChange={event => setRole(event.target.value)}>
          <NativeSelectOption value="teacher-demo">Преподаватель</NativeSelectOption>
          <NativeSelectOption value="teacher-guest">Гость без права публикации</NativeSelectOption>
        </NativeSelect></Label>
        <Label>Код доступа<Input type="password" value={code} onChange={event => setCode(event.target.value)} placeholder="Если задан для стенда" /></Label>
        {error && <Feedback error>{error}</Feedback>}
        <Button disabled={busy}>{busy ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}{busy ? "Вход…" : "Войти"}</Button>
      </form>
    </Card>
  </main>;
}

function Brand() { return <span className="brand" aria-hidden="true"><GraduationCap /></span>; }

function Feedback({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <Alert className={error ? "feedback feedback-error" : "feedback"} role={error ? "alert" : "status"}>
    <AlertDescription>{children}</AlertDescription>
  </Alert>;
}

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
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const messageEnd = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState("");
  useEffect(() => {
    if (page === "chat" && (messages.length || sending)) messageEnd.current?.scrollIntoView({ block: "end" });
  }, [page, messages.length, sending]);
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
      setSending(text);
      let reply: Reply;
      try {
        reply = await request<Reply>("/chat", token, "POST", { conversation_id: conversation, text });
      } finally {
        setSending("");
      }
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
    <aside className="sidebar">
      <div className="identity"><Brand /><div><strong>Преподаватель</strong><span>Рабочее пространство</span></div></div>
      <nav aria-label="Разделы">{(Object.keys(pages) as Page[]).map(key => {
        const Icon = pageIcons[key];
        return <Button variant="ghost" className="nav-button" key={key} aria-current={page === key ? "page" : undefined}
          onClick={() => go(key)} disabled={!!busy}><Icon />{pages[key]}</Button>;
      })}</nav>
      <div className="sidebar-bottom">
        <Collapsible className="demo">
          <CollapsibleTrigger asChild><Button variant="ghost" className="nav-button"><Settings2 />Управление демо<ChevronDown className="disclosure" /></Button></CollapsibleTrigger>
          <CollapsibleContent className="demo-options">
            <Button variant="outline" aria-pressed={flags.schedule_down} onClick={() => setFlag("schedule_down")} disabled={!!busy}>Сбой расписания: {flags.schedule_down ? "вкл." : "выкл."}</Button>
            <Button variant="outline" aria-pressed={flags.materials_down} onClick={() => setFlag("materials_down")} disabled={!!busy}>Сбой материалов: {flags.materials_down ? "вкл." : "выкл."}</Button>
            <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" disabled={!!busy}>Сбросить демо</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader><AlertDialogTitle>Сбросить демо-данные?</AlertDialogTitle>
                  <AlertDialogDescription>Черновики, публикации и все сеансы стенда будут удалены.</AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>Отмена</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void run("Сбрасываем демо…", async () => { await request("/demo/reset", token, "POST"); signOut(true); })}>Сбросить</AlertDialogAction></AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </CollapsibleContent>
        </Collapsible>
        <div className="account">
          <span className="account-avatar" aria-hidden="true">{session.teacher.name.slice(0, 1)}</span>
          <span className="account-name">{session.teacher.name}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Выйти" title="Выйти" onClick={() => signOut()} disabled={!!busy}><LogOut /></Button>
        </div>
      </div>
    </aside>
    <header className="topbar">
      <h1>{pages[page]}</h1>
      {page === "chat" && <Button variant="outline" size="sm" disabled={!!busy || (!messages.length && !prompt)}
        onClick={() => { setConversation(undefined); setMessages([]); setPrompt(""); promptInput.current?.focus(); }}><Plus />Новый диалог</Button>}
    </header>
    <main className={"workspace" + (page === "chat" ? " workspace-chat" : "")}>
        {error && <Feedback error>{error}</Feedback>}
        {notice && <Feedback>{notice}</Feedback>}
        {busy && !sending && <p role="status" className="busy"><LoaderCircle className="animate-spin" />{busy}</p>}
        {page === "chat" && <>
          <div className="messages">
            {!messages.length && !sending && <section className="welcome">
              <div className="welcome-icon"><Sparkles aria-hidden="true" /></div>
              <h2>Чем помочь сегодня?</h2>
              <p>Найдите материалы, проверьте расписание или подготовьте занятие.</p>
              <div className="suggestions">{prompts.map(({ icon: Icon, ...item }) =>
                <Button variant="outline" className="suggestion" key={item.title} disabled={!!busy} onClick={() => {
                  if (item.send) send(item.text);
                  else { setPrompt(item.text); promptInput.current?.focus(); }
                }}><span className="suggestion-icon"><Icon /></span><span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight className="suggestion-arrow" /></Button>
              )}</div>
            </section>}
            {messages.map(({ text, reply }, index) => <article key={index} className={reply ? "message" : "user-message"}>
              <strong>{reply ? "Помощник" : "Вы"}</strong>
              {reply ? <ReplyText reply={reply} openSource={openSource} /> : <p className="plain">{text}</p>}
              {reply?.draft_id && <Button variant="outline" disabled={!!busy} onClick={() => void run("Открываем черновик…", async () => {
                await loadDraft(reply.draft_id!); setPage("drafts");
              })}>Открыть черновик</Button>}
              {reply?.preview && <Button variant="outline" disabled={!!busy} onClick={() => void run("Открываем предпросмотр…", async () => {
                setPreview(await request<Preview>("/previews/" + reply.preview!.id, token));
              })}>Открыть предпросмотр v{reply.preview.version}</Button>}
              {reply?.file && <Button variant="outline" disabled={!!busy} onClick={() => void run("Скачиваем презентацию…", () => downloadPptx(reply.file!.file_id, token))}><ArrowDownToLine />Скачать PPTX</Button>}
            </article>)}
            {sending && <><article className="user-message"><strong>Вы</strong><p className="plain">{sending}</p></article>
              <p role="status" className="busy"><LoaderCircle className="animate-spin" />Готовим ответ…</p></>}
            <div ref={messageEnd} />
          </div>
          <div className="composer-dock">
            <Card className="composer">
              <form onSubmit={event => { event.preventDefault(); send(prompt); }}>
                <Label className="sr-only" htmlFor="prompt">Сообщение помощнику</Label>
                <Textarea id="prompt" ref={promptInput} rows={2} maxLength={4000} value={prompt} disabled={!!busy}
                  onChange={event => setPrompt(event.target.value)} placeholder="Сообщение помощнику…"
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault(); send(prompt);
                    }
                  }} />
                <div className="composer-footer"><span>Shift + Enter для новой строки</span>
                  <Button type="submit" size="icon" aria-label="Отправить сообщение" title="Отправить сообщение" disabled={!!busy || !prompt.trim()}><ArrowUp /></Button>
                </div>
              </form>
            </Card>
          </div>
        </>}
        {page === "drafts" && <Drafts token={token} courses={session.courses} selected={draft} setSelected={setDraft}
          loadDraft={loadDraft} run={run} busy={!!busy} setPreview={setPreview} openSource={openSource} />}
        {page === "materials" && <Materials token={token} courses={session.courses} run={run} busy={!!busy} setNotice={setNotice} />}
        {page === "journal" && <Card className="panel journal">
          <h2>Записей: {journal?.total ?? "—"}</h2>
          <Button variant="outline" disabled={!!busy} onClick={() => void run("Обновляем журнал…", loadJournal)}>Обновить</Button>
          {journal?.total === 0 && <p>Публикаций пока нет.</p>}
          {journal?.publications.map(item => <Collapsible key={item.id} className="publication">
            <CollapsibleTrigger asChild><Button variant="ghost" className="publication-trigger">{item.title}<ChevronDown /></Button></CollapsibleTrigger><CollapsibleContent className="publication-body">
            <p>{session.courses.find(course => course.id === item.course_id)?.title ?? item.course_id} · {item.group_id} · версия {item.version}</p>
            <p>Опубликовано {dateTime.format(new Date(item.published_at))}. Срок: {item.deadline ? dateTime.format(new Date(item.deadline)) : "без срока"}</p>
            <div className="plain">{item.body}</div><small>{item.id}</small>
          </CollapsibleContent></Collapsible>)}
        </Card>}
    </main>
    <aside className="context" aria-label="Рабочий контекст">
      <section className="schedule">
        <div className="context-heading"><CalendarDays /><h2>Расписание</h2></div>
        <p className="context-date">{now ? "Сегодня · " + dateTime.format(new Date(now)) + " · Якутск" : "Сегодня"}</p>
        {scheduleError ? <Feedback error>{scheduleError}</Feedback>
          : !lessons ? <p className="muted" role="status">Загрузка расписания…</p>
          : lessons.length === 0 ? <p className="muted">Занятий нет.</p>
          : lessons.map(lesson => <Card className="lesson" key={lesson.id}>
            <time><Clock3 />{clock.format(new Date(lesson.starts_at))}–{clock.format(new Date(lesson.ends_at))}</time>
            <strong>{lesson.course_title}</strong><span>{lesson.topic}</span>
            <small>{lesson.group_id} · {lesson.room}</small>
          </Card>)}
      </section>
      {page === "chat" && <Separator className="my-4" />}
      {page === "chat" && <Coursework token={token} courses={session.courses} run={run} busy={!!busy}
        openDraft={async id => { await loadDraft(id); setPage("drafts"); }} />}
    </aside>
    {preview && <Panel title="Предпросмотр публикации" close={() => setPreview(undefined)}>
      <Badge variant="secondary">Версия {preview.version} · {previewStatus[preview.status]}</Badge>
      <h3>{preview.title}</h3><p>{preview.course_title} · {preview.group_id}</p>
      <p>Срок: {preview.deadline ? dateTime.format(new Date(preview.deadline)) + " (Якутск)" : "без срока"}</p>
      <div className="preview-body plain">{preview.body}</div>
      {preview.status === "pending" && <div className="actions">
        <Button className="primary" disabled={!!busy} onClick={() => decide("confirm")}>Подтвердить</Button>
        <Button variant="outline" disabled={!!busy} onClick={() => decide("cancel")}>Отменить</Button>
      </div>}
      {preview.status === "confirmed" && <div className="actions">
        <Button variant="outline" disabled={!!busy} onClick={() => decide("confirm")}>Подтвердить повторно</Button>
        <Button variant="outline" disabled={!!busy} onClick={() => { setPreview(undefined); go("journal"); }}>Открыть журнал</Button>
      </div>}
      {(preview.status === "stale" || preview.status === "cancelled") && <div className="actions">
        <Button variant="outline" disabled={!!busy} onClick={() => void run("Открываем актуальную версию…", async () => {
          await loadDraft(preview.draft_id); setPreview(undefined); setPage("drafts");
        })}>Открыть актуальную версию</Button>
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
      return ref ? <Button variant="outline" className="inline" onClick={() => openSource(ref)}>{children}</Button> : <span>{children}</span>;
    } }}>{content}</Markdown>
    {sources.length > 0 && <div className="source-list">{sources.map((source, index) =>
      <Button variant="outline" key={source.anchor} onClick={() => openSource(source)}>[{index + 1}] {source.title}</Button>)}</div>}
    {!!reply.trace?.length && <Collapsible className="trace">
      <CollapsibleTrigger asChild><Button variant="ghost" size="sm">Трасса инструментов · {reply.trace.length}<ChevronDown /></Button></CollapsibleTrigger>
      <CollapsibleContent><ol>{reply.trace.map((step, index) => <li key={index}><code>{step.tool}</code> · {step.status}{step.detail_code ? " · " + step.detail_code : ""}</li>)}</ol></CollapsibleContent>
    </Collapsible>}
  </>;
}

function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent className="drawer" aria-describedby={undefined}>
      <SheetHeader><SheetTitle>{title}</SheetTitle></SheetHeader>
      <div className="drawer-body">{children}</div>
    </SheetContent>
  </Sheet>;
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
