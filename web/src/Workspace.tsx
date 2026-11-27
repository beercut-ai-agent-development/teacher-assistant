import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, deadlineInput, errorText, request } from "./api";
import type { Course, DocumentRef, Draft, Material, Preview, Source } from "./api";

type Run = (label: string, action: () => Promise<void>) => Promise<void>;
type Common = { token: string; courses: Course[]; run: Run; busy: boolean };
const kindLabel = { assignment: "Задание", announcement: "Объявление", lesson_plan: "План занятия", feedback: "Отзыв" };

function useList<T, R>(path: string, token: string, field: keyof R) {
  const [items, setItems] = useState<T[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void request<R>(path, token).then(data => {
      if (active) setItems(data[field] as T[]);
    }).catch(error => { if (active) setError(errorText(error)); });
    return () => { active = false; };
  }, [path, token, field]);
  return { items, setItems, error };
}

type DraftProps = Common & {
  selected?: Draft; setSelected: (draft: Draft) => void; loadDraft: (id: string) => Promise<void>;
  setPreview: (preview: Preview) => void; openSource: (source: Source) => void;
};
export function Drafts(props: DraftProps) {
  const { token, busy, run, selected, loadDraft } = props;
  const { items, setItems, error } = useList<Draft, { drafts: Draft[] }>("/drafts", token, "drafts");
  return <div className="split">
    <section className="panel picker">
      <h2>Мои черновики</h2>
      {error ? <p role="alert" className="error">{error}</p> : !items ? <p>Загрузка…</p>
        : !items.length ? <p>Попросите помощника создать черновик в диалоге.</p>
        : items.map(item => <button key={item.id} aria-pressed={selected?.id === item.id} disabled={busy}
          onClick={() => void run("Открываем черновик…", () => loadDraft(item.id))}>
          <strong>{item.current.title}</strong><small>{kindLabel[item.kind]} · v{item.current.version}</small>
        </button>)}
    </section>
    {selected && <DraftEditor key={selected.id + ":" + selected.current.version} {...props} draft={selected} onSaved={updated => {
      props.setSelected(updated);
      setItems(previous => previous?.map(item => item.id === updated.id ? updated : item));
    }} />}
  </div>;
}

function DraftEditor({ draft, token, courses, busy, run, onSaved, setPreview, openSource }: DraftProps & {
  draft: Draft; onSaved: (draft: Draft) => void;
}) {
  const current = draft.current;
  const originalDeadline = deadlineInput(current.deadline);
  const [title, setTitle] = useState(current.title);
  const [body, setBody] = useState(current.body);
  const [group, setGroup] = useState(current.group_id ?? "");
  const [deadline, setDeadline] = useState(originalDeadline);
  const [saved, setSaved] = useState(false);
  const course = courses.find(course => course.id === draft.course_id);
  const dirty = title !== current.title || body !== current.body || group !== (current.group_id ?? "") || deadline !== originalDeadline;
  const publishable = course?.can_publish && (draft.kind === "assignment" || draft.kind === "announcement");

  function save(event: FormEvent) {
    event.preventDefault();
    void run("Сохраняем черновик…", async () => {
      const updates = {
        ...(title !== current.title && { title }),
        ...(body !== current.body && { body }),
        ...(group !== (current.group_id ?? "") && { group_id: group || null }),
        ...(deadline !== originalDeadline && { deadline: deadline || null }),
      };
      const updated = await request<Draft>("/drafts/" + draft.id, token, "PATCH", updates);
      setSaved(true);
      onSaved(updated);
    });
  }

  return <form className="panel form" onSubmit={save}>
    <p className="tag">Черновик · версия {current.version}</p>
    <h2>{kindLabel[draft.kind]} · {course?.title ?? draft.course_id}</h2>
    <label>Заголовок<input required value={title} onChange={event => setTitle(event.target.value)} /></label>
    <div className="fields">
      <label>Группа<select value={group} onChange={event => setGroup(event.target.value)}>
        <option value="">Не выбрана</option>
        {course?.groups.map(group => <option key={group}>{group}</option>)}
      </select></label>
      <label>Срок сдачи (Якутск)<input type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></label>
    </div>
    <label>Текст<textarea required rows={12} value={body} onChange={event => setBody(event.target.value)} /></label>
    {current.sources.length > 0 && <div className="source-list">{current.sources.map((source, index) =>
      <button type="button" key={source.anchor} onClick={() => openSource(source)}>[{index + 1}] {source.title}</button>)}</div>}
    {saved && !dirty && <p role="status">Черновик сохранён.</p>}
    <div className="actions">
      <button className="primary" disabled={busy || !dirty}>Сохранить</button>
      {publishable && <button type="button" disabled={busy || dirty} onClick={() =>
        void run("Готовим предпросмотр…", async () => setPreview(await request<Preview>("/drafts/" + draft.id + "/preview", token, "POST")))
      }>Предпросмотр публикации</button>}
    </div>
  </form>;
}

const materialPath = ({ course_id, slug }: DocumentRef) => "/materials/" + encodeURIComponent(course_id) + "/" + encodeURIComponent(slug);

export function Materials({ token, courses, run, busy, setNotice }: Common & { setNotice: (text: string) => void }) {
  const { items, setItems, error } = useList<DocumentRef, { documents: DocumentRef[] }>("/materials", token, "documents");
  const [material, setMaterial] = useState<Material>();
  const [isNew, setIsNew] = useState(false);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!material) return;
    const { title, markdown } = material;
    void run("Сохраняем материал…", async () => {
      const path = materialPath(material);
      if (isNew) {
        try {
          await request(path, token);
          throw new Error("Документ с таким идентификатором уже существует. Откройте его из списка.");
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "document_not_found") throw error;
        }
      }
      await request(path, token, "PUT", { title, markdown });
      setIsNew(false);
      setNotice("Материал сохранён и доступен в поиске.");
      setItems((await request<{ documents: DocumentRef[] }>("/materials", token)).documents);
    });
  }

  return <div className="split">
    <section className="panel picker">
      <h2>Документы курсов</h2>
      <button disabled={busy || !courses.length} onClick={() => {
        setIsNew(true); setMaterial({ course_id: courses[0]!.id, slug: "", title: "", markdown: "" });
      }}>Добавить документ</button>
      {error ? <p role="alert" className="error">{error}</p> : !items ? <p>Загрузка…</p> : items.map(item =>
        <button key={materialPath(item)} aria-pressed={!isNew && materialPath(item) === (material && materialPath(material))}
          disabled={busy} onClick={() => void run("Загружаем документ…", async () => {
            setMaterial(await request<Material>(materialPath(item), token)); setIsNew(false);
          })}><strong>{item.title}</strong><small>{courses.find(course => course.id === item.course_id)?.title}</small></button>)}
    </section>
    {material && <form className="panel form" onSubmit={save}>
      <h2>{isNew ? "Новый документ" : "Редактор материала"}</h2>
      {isNew && <div className="fields">
        <label>Курс<select value={material.course_id} onChange={event => setMaterial({ ...material, course_id: event.target.value })}>
          {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>
        <label>Идентификатор<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="primer-dokumenta"
          value={material.slug} onChange={event => setMaterial({ ...material, slug: event.target.value })} /></label>
      </div>}
      <label>Название<input required value={material.title} onChange={event => setMaterial({ ...material, title: event.target.value })} /></label>
      <label>Текст Markdown<textarea rows={16} value={material.markdown} onChange={event => setMaterial({ ...material, markdown: event.target.value })} /></label>
      <button className="primary" disabled={busy}>Сохранить материал</button>
    </form>}
  </div>;
}

export function Coursework({ token, courses, run, busy, openDraft }: Common & { openDraft: (id: string) => Promise<void> }) {
  const [courseId, setCourseId] = useState("db");
  const [file, setFile] = useState<File>();
  const [submission, setSubmission] = useState<string>();
  if (!courses.some(course => course.id === "db")) return null;

  function review(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    void run("Проверяем работу…", async () => {
      if (!file.name.toLowerCase().endsWith(".sql") || file.size > 64 * 1024) {
        throw new Error("Выберите SQL-файл размером до 64 КиБ.");
      }
      let id = submission;
      try {
        if (!id) {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          const uploaded = await request<{ submission_id: string }>("/submissions", token, "POST", { course_id: courseId, text });
          id = uploaded.submission_id;
          setSubmission(id);
        }
        const result = await request<{ id: string }>("/tools/review_submission", token, "POST", {
          submission_id: id, assignment_anchor: "db/praktika-4#zadanie", criteria_anchor: "db/praktika-4#kriterii-i-shkala",
        });
        await openDraft(result.id);
      } catch (error) {
        if (error instanceof ApiError && (error.status === 405 || error.code === "not_found")) {
          throw new Error("API проверки работ ещё не подключён к этому стенду.");
        }
        if (error instanceof TypeError) throw new Error("Сохраните SQL-файл в кодировке UTF-8.");
        throw error;
      }
    });
  }

  return <details className="panel coursework"><summary>Проверить работу по «Практике 4»</summary>
    <form className="form" onSubmit={review}>
      <label>Курс<select value={courseId} onChange={event => { setCourseId(event.target.value); setSubmission(undefined); }}>
        {courses.filter(course => course.id === "db").map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
      </select></label>
      <label>Работа студента (.sql, UTF-8, до 64 КиБ)<input type="file" accept=".sql" required
        onChange={event => { setFile(event.target.files?.[0]); setSubmission(undefined); }} /></label>
      <button disabled={busy || !file}>Загрузить и проверить</button>
    </form>
  </details>;
}
