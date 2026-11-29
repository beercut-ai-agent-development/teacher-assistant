// The scenario phrases the empty conversation offers.

/** The phrases of the Design's empty conversation, as the teacher would type them. */
export const SUGGESTIONS: readonly { prompt: string; hint: string }[] = [
  { prompt: 'Что у меня сегодня?', hint: 'Пары на сегодня по расписанию' },
  { prompt: 'Что сдавать по JOIN?', hint: 'Требования к сдаче из материалов курса' },
  { prompt: 'Подготовь план занятия и задание по JOIN для ИС-21', hint: 'Два черновика с источниками' },
  { prompt: 'Какой дедлайн практики для ИС-21?', hint: 'Срок из материалов, если он там есть' },
  { prompt: 'Сделай слайды по JOIN для ИС-21', hint: 'Презентация PPTX для скачивания' },
  { prompt: 'Напиши объявление для ИС-21: ', hint: 'Допишите текст объявления после двоеточия' },
]
