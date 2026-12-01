# React Bits: справка для веб-клиента

Проверено 28.11.2026 по reactbits.dev и репозиторию DavidHDev/react-bits. Компоненты ставятся как исходный код, который остаётся в проекте.

## Установка

Четыре варианта каждого компонента различаются суффиксом: `JS-CSS`, `JS-TW`, `TS-CSS`, `TS-TW`. В проекте без Tailwind нужен `TS-CSS`.

```bash
npx jsrepo@latest add https://reactbits.dev/r/SplitText-TS-CSS
npx shadcn@latest add @react-bits/SplitText-TS-CSS
```

`shadcn add` может потребовать `components.json` и Tailwind. Надёжный путь без них: реестр открыт, файл `https://reactbits.dev/r/<Имя>-TS-CSS.json` содержит полный текст компонента и список зависимостей. Его можно скачать и разложить файлы вручную. Ручное копирование со страницы компонента тоже поддерживается.

## Лицензия

MIT + Commons Clause. Можно использовать, менять и распространять в составе приложения. Нельзя продавать и распространять сами компоненты отдельно или набором. Уведомление об авторских правах хранится рядом с кодом.

## Зависимости

| Что | Пакеты |
|---|---|
| motion | `motion@^12.23.12` |
| gsap | `gsap@^3.13.0`; SplitText ещё требует `@gsap/react@^2.1.2` |
| Иконки (AnimatedList, Stepper) | `@hugeicons/react`, `@hugeicons/core-free-icons` |
| Dock | `react-dom@^19` |
| Фоны | свой WebGL через `getContext('webgl')`, пакетов нет |

Без зависимостей: ShinyText, GradientText, Magnet, GlareHover, SpotlightCard, TiltedCard, Counter, ClickSpark, StarBorder.

## Компоненты, которые подходят приложению

| Компонент | Что делает | Главные свойства | Зависимости | Замечания |
|---|---|---|---|---|
| BlurText | слова или буквы проявляются из размытия | `text`, `animateBy`, `direction`, `delay`, `stepDuration` | motion | короткие заголовки |
| SplitText | посимвольное появление | `text`, `splitType`, `delay`, `duration`, `from`, `to`, `trigger` | gsap, @gsap/react | ломает выделение текста, только для коротких заголовков |
| ShinyText | блик пробегает по тексту | `text`, `speed`, `color`, `shineColor`, `disabled` | нет | бесконечная анимация |
| TextType | эффект печати | `text`, `typingSpeed`, `pauseDuration`, `loop`, `showCursor` | gsap | мигающий курсор |
| RotatingText | сменяет фразы | `texts`, `rotationInterval`, `auto`, `loop` | motion | бесконечная смена |
| CountUp | число набегает до значения | `from`, `to`, `duration`, `separator` | motion | |
| Counter | цифры-барабаны | `value`, `duration` | нет | |
| FadeContent | появление блока | `blur`, `duration`, `delay`, `trigger`, `once` | gsap | |
| AnimatedContent | появление со сдвигом | `distance`, `direction`, `duration`, `trigger`, `once` | gsap | |
| ClickSpark | искры при нажатии | `sparkColor`, `sparkCount`, `duration`, `disabled` | нет (canvas) | короткая вспышка |
| StarBorder | звезда бежит по рамке | `color`, `duration`, `thickness` | нет (canvas) | бесконечная; в CSS есть глобальный селектор `a.star-border` |
| SpotlightCard | карточка с пятном света за курсором | `spotlightColor`, `intensity`, `theme` | нет | своя тема, не связана с темой приложения |
| AnimatedList | строки появляются по очереди, стрелки с клавиатуры | `items`, `renderItem`, `onItemSelect`, `animateOnce` | hugeicons | свои стили |
| Stepper | шаги с анимированным индикатором | `Stepper` и дочерние `Step` | hugeicons | |
| Aurora | мягкое сияние | `colorStops`, `amplitude`, `speed`, `paused` | нет (WebGL) | останавливается, когда вкладка скрыта |
| Threads | текущие нити | `color`, `amplitude`, `lineCount`, `speed`, `paused` | нет (WebGL) | |

## Что учитывать

- CSS компонента лежит рядом с `.tsx` и импортируется как `./<Имя>.css`. Vite это понимает.
- Имена классов короткие и глобальные (`.stepper`, `.counter`, `.animated-list`, `.spotlight-card`, `.star-border`). Они могут пересечься со стилями дизайн-системы: после установки проверить и при необходимости добавить префикс.
- Каждый компонент из списка сам читает `prefers-reduced-motion`, но поведение разное: пропуск, сокращение или затухание.
- Цвета передаются свойствами и не связаны с токенами темы. Значения нужно передавать явно из одного места.
- Фоны на WebGL работают непрерывно. Их место — экран входа; на рабочих экранах фон выключается (`paused` или размонтирование).
- Для React Native у React Bits ничего нет.
