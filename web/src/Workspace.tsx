import { ChevronDown, FileUp } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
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
    <Card className="panel picker">
      <h2>Мои черновики</h2>
      {error ? <Alert role="alert"><AlertDescription>{error}</AlertDescription></Alert> : !items ? <p>Загрузка…</p>
        : !items.length ? <p>Попросите помощника создать черновик в диалоге.</p>
        : items.map(item => <Button variant="outline" key={item.id} aria-pressed={selected?.id === item.id} disabled={busy}
          onClick={() => void run("Открываем черновик…", () => loadDraft(item.id))}>
          <strong>{item.current.title}</strong><small>{kindLabel[item.kind]} · v{item.current.version}</small>
        </Button>)}
    </Card>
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

  return <Card className="panel"><form className="form" onSubmit={save}>
    <Badge variant="secondary">Черновик · версия {current.version}</Badge>
    <h2>{kindLabel[draft.kind]} · {course?.title ?? draft.course_id}</h2>
    <Label>Заголовок<Input required value={title} onChange={event => setTitle(event.target.value)} /></Label>
    <div className="fields">
      <Label>Группа<NativeSelect className="w-full" value={group} onChange={event => setGroup(event.target.value)}>
        <NativeSelectOption value="">Не выбрана</NativeSelectOption>
        {course?.groups.map(group => <NativeSelectOption key={group}>{group}</NativeSelectOption>)}
      </NativeSelect></Label>
      <Label>Срок сдачи (Якутск)<Input type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></Label>
    </div>
    <Label>Текст<Textarea required rows={12} value={body} onChange={event => setBody(event.target.value)} /></Label>
    {current.sources.length > 0 && <div className="source-list">{current.sources.map((source, index) =>
      <Button variant="outline" type="button" key={source.anchor} onClick={() => openSource(source)}>[{index + 1}] {source.title}</Button>)}</div>}
    {saved && !dirty && <p role="status">Черновик сохранён.</p>}
    <div className="actions">
      <Button className="primary" disabled={busy || !dirty}>Сохранить</Button>
      {publishable && <Button variant="outline" type="button" disabled={busy || dirty} onClick={() =>
        void run("Готовим предпросмотр…", async () => setPreview(await request<Preview>("/drafts/" + draft.id + "/preview", token, "POST")))
      }>Предпросмотр публикации</Button>}
    </div>
  </form></Card>;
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
    <Card className="panel picker">
      <h2>Документы курсов</h2>
      <Button variant="outline" disabled={busy || !courses.length} onClick={() => {
        setIsNew(true); setMaterial({ course_id: courses[0]!.id, slug: "", title: "", markdown: "" });
      }}>Добавить документ</Button>
      {error ? <Alert role="alert"><AlertDescription>{error}</AlertDescription></Alert> : !items ? <p>Загрузка…</p> : items.map(item =>
        <Button variant="outline" key={materialPath(item)} aria-pressed={!isNew && materialPath(item) === (material && materialPath(material))}
          disabled={busy} onClick={() => void run("Загружаем документ…", async () => {
            setMaterial(await request<Material>(materialPath(item), token)); setIsNew(false);
          })}><strong>{item.title}</strong><small>{courses.find(course => course.id === item.course_id)?.title}</small></Button>)}
    </Card>
    {material && <Card className="panel"><form className="form" onSubmit={save}>
      <h2>{isNew ? "Новый документ" : "Редактор материала"}</h2>
      {isNew && <div className="fields">
        <Label>Курс<NativeSelect className="w-full" value={material.course_id} onChange={event => setMaterial({ ...material, course_id: event.target.value })}>
          {courses.map(course => <NativeSelectOption key={course.id} value={course.id}>{course.title}</NativeSelectOption>)}
        </NativeSelect></Label>
        <Label>Идентификатор<Input required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="primer-dokumenta"
          value={material.slug} onChange={event => setMaterial({ ...material, slug: event.target.value })} /></Label>
      </div>}
      <Label>Название<Input required value={material.title} onChange={event => setMaterial({ ...material, title: event.target.value })} /></Label>
      <Label>Текст Markdown<Textarea rows={16} value={material.markdown} onChange={event => setMaterial({ ...material, markdown: event.target.value })} /></Label>
      <Button className="primary" disabled={busy}>Сохранить материал</Button>
    </form></Card>}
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

  return <Collapsible className="coursework"><CollapsibleTrigger asChild><Button variant="outline" className="coursework-trigger"><FileUp />Проверить работу<ChevronDown className="disclosure" /></Button></CollapsibleTrigger><CollapsibleContent>
    <form className="form" onSubmit={review}>
      <Label>Курс<NativeSelect className="w-full" value={courseId} onChange={event => { setCourseId(event.target.value); setSubmission(undefined); }}>
        {courses.filter(course => course.id === "db").map(course => <NativeSelectOption key={course.id} value={course.id}>{course.title}</NativeSelectOption>)}
      </NativeSelect></Label>
      <Label>Работа студента (.sql, UTF-8, до 64 КиБ)<Input type="file" accept=".sql" required
        onChange={event => { setFile(event.target.files?.[0]); setSubmission(undefined); }} /></Label>
      <Button variant="outline" disabled={busy || !file}>Загрузить и проверить</Button>
    </form>
  </CollapsibleContent></Collapsible>;
}
