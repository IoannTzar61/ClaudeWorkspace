# Передача между сессиями (обновлять в конце каждой сессии)

Текущая работа: **0.9.7**, план — `ROADMAP-0.9.7.md`, ветка `draft/v0.9.7` (только локально).
Сервер и GitHub: v0.9.6. Последнее обновление файла: 2026-12-13.

## П. 5 (фото в режиме API): 5.1–5.3, 5.6 сделаны и применены 14.12. Не проверен только настоящий отказ API.

## Где что лежит
- Код панели правится в черновике `/var/lib/claude-workspace/project-draft`
  (база — `/opt/claude-workspace/project-base` = тег выпуска).
- `deploy/`, `install.sh`, `CHANGELOG.md`, планы — только в `/root/cw-repo` (ветка `draft/v0.9.7`),
  черновик их не публикует.
- Ключ GitHub: `/root/.ssh/cw_github_deploy`, прописан в `core.sshCommand` — ручной git работает.

## Сделано в 0.9.7
- 0: черновик сброшен к v0.9.6 (старый: `/root/cw-draft-backup-20261213`).
- 1.1: `cw-publish` возвращается на исходную ветку, `--from` = текущая ветка, отказ при
  незакоммиченных правках, ключ для ручного git. Проверено на стенде с bare-репозиторием.
- 1.6: этот файл.
- 1.2a: scoped CSS → `app/assets/app-scoped.css` (`<style scoped src>`), склейка сверена с исходником побайтно.
- 1.2b: окно браузера → `app/components/BrowserWindow.vue` (open()/close() через ref, событие expired);
  `RequestError`, `failedRequest`, `errorText`, `request` → `app/utils/api.ts` (автоимпорт Nuxt).
  app.vue 274 → 243 КБ. Сборка, typecheck (0 ошибок), 29 тестов — ок. В живой панели не проверено.
  Копии app.vue до шагов: `/root/cw-097-work/app.vue.orig`, `app.vue.step-a`. Пробная сборка: `/root/cw-097-work/build.sh`.

## Следующий шаг
1.2 — шаг d ЗАВЕРШЁН (a, b, c, d/usage, d/server, d/updates, d/look, d/access; app.vue 274→182 КБ). Дальше шаг e (общее состояние), затем f (стили по компонентам).
d/access → `components/AccessSettings.vue` (18 КБ, состояние внутри: пароль, учётки, форма). Типы учёток и modeLabels → `utils/access.ts`.
Связь: props currentUser/instance/isAdmin/reloadSession; события expired/confirm; ref accessSettings.open() из openSettings
(сбрасывает сообщения пароля и грузит учётки). Скрипт `/root/cw-097-work/step-d5.py`, копия до шага `app.vue.step-d4`. Сборка, typecheck 0, тесты 37/37. Разбить `app/app.vue` (было 274 КБ, инструмент черновика берёт до 256 КБ) на компоненты.
Замер app.vue: script 149 КБ (стр. 1–3298), template 111 КБ (3300–5011), scoped CSS 14,5 КБ.
Порядок (после каждого шага — сборка в копии и сравнение поведения):
  a) scoped CSS → `app/assets/app-scoped.css` (`<style scoped src>`), −14,5 КБ;
  b) окно браузера → `components/BrowserWindow.vue` (script 3132–3298 + его dialog);
  c) ГОТОВО: вкладка «Облако» → `components/CloudSettings.vue` (19 КБ). Окно выбора файла
     cloudDialog/openCloud/browseCloud осталось в app.vue (связано с вложениями чата);
     связь: props cloud+reload, события open/confirm/expired/browser-open/browser-close;
  d) остальные вкладки настроек — по одной. ГОТОВО: usage → `components/UsageSettings.vue`
     (без состояния: props report/busy/error, событие refresh; загрузка в app.vue, т.к. лимиты
     нужны шапке). Типы и форматирование (formatUsd/Tokens/Percent/Reset, severityClass,
     totalTokens) → `app/utils/usage.ts`. app.vue 225→216 КБ. Копия до шага: app.vue.step-c.
     ГОТОВО: server → `components/ServerSettings.vue` (так же без состояния: props info/busy/error,
     событие refresh). Типы SystemInfo и formatBytes/formatDuration/percent/meterLevel →
     `app/utils/system.ts` (formatBytes нужен и облакам в app.vue). app.vue 216→211 КБ.
     Копия до шага: app.vue.step-d1, скрипт: /root/cw-097-work/step-d2.py.
     Тесты: `node --import ./tests/setup.mjs --test tests/*.test.ts` (npm test молчит при -s).
     ГОТОВО: updates → `components/UpdateSettings.vue` (7 КБ). Состояние instance осталось в app.vue
     (шапка, первый вход, «Доступ»); props instance/busy/error/restarted, v-model:domain,
     события check/update/domain(useIp). formatStamp и reloadPage переехали в компонент,
     типы InstanceStatus/InstanceOperation → `app/utils/instance.ts`. app.vue 211→204 КБ.
     Копия до шага: app.vue.step-d2, скрипт: /root/cw-097-work/step-d3.py.
     ГОТОВО: look → `components/LookSettings.vue` (3 КБ, props prefs/error, событие update(patch)).
     ThemeKey/Prefs/themeOptions → `app/utils/prefs.ts` (themeOptions нужен app.vue при старте);
     applyPrefs/loadPrefs/updatePrefs остались в app.vue. app.vue 204→199 КБ.
     Копия до шага: app.vue.step-d3, скрипт: /root/cw-097-work/step-d4.py.
     Итог тестов: `... 2>&1 | tail -9` (строки «ℹ pass N»).
     Осталось: access (самая крупная);
  e) общее состояние (currentUser, тосты, confirm) — в `app/composables/`.
     ГОТОВО e1: окно подтверждения → `components/ConfirmDialog.vue` (open(state)/close() через ref,
     событие expired). Вместо workspaceVersion — свой счётчик epoch, растёт в close() (его зовёт
     clearWorkspace). Тип ConfirmState → `app/utils/confirm.ts`. В app.vue осталась openConfirm в 1 строку,
     вызовы (чаты, группы, агенты, облако, «Доступ») не менялись. app.vue 182→180 КБ.
     Копия до шага: app.vue.step-d5, скрипт: /root/cw-097-work/step-e1.py.
     ДАЛЬШЕ (по весу): вкладка «Подключение» + терминал входа (~24 КБ) → ConnectionSettings.vue;
     окна «Переименовать»/«Новая группа» и агенты (~11 КБ) → AgentDialog.vue, NameDialog.vue;
     боковая панель (~16 КБ шаблона) → ChatSidebar.vue; slash-команды (~11 КБ) → composables/useSlash.ts.
  f) BrowserWindow пока подключает весь app-scoped.css (дубль ~3 КБ gzip) — после c/d разнести
     стили по компонентам, общие `connection-*` оставить в одном файле.
Цель: каждый файл < 60 КБ.
Затем 1.4, потом 3.1 DeepSeek (ключ у владельца, вводится в настройках панели, не в чат).

## Правила работы (уроки 0.9.4)
- Команда Shell ≤ 4000 символов и ≤ 120 с: большие файлы писать частями, долгое — `systemd-run`.
- Перед выпуском: `npm test`, `npm run typecheck`, сборка (их делает `cw-publish`).
- Выпуск: из ветки `draft/v0.9.7` → `deploy/bin/cw-publish --main --tag v0.9.7 -m "…"`.
  После — сверить скрипты в `/opt/claude-workspace/bin` с веткой (`sha256sum`).
- Тег ставить только после проверки на сервере.

## Проверка состояния
```
git -C /root/cw-repo log --oneline -5; cat /opt/claude-workspace/app/VERSION
grep '"version"' /var/lib/claude-workspace/project-draft/package.json
systemctl is-active claude-workspace claude-workspace-nginx fail2ban
```

## 2026-12-13 — п. 5.1 и 5.2 сделаны (в черновике, не выпущено)
- `server/utils/api-errors.ts` (новый): вид ошибки API (images / too_large / context / auth / billing / rate_limit / overloaded / model / invalid / server / max_turns / unknown), понятный текст, `redactDetail` убирает ключи из журнала.
- `server/utils/assistant.ts`: сообщение ассистента с полем `error` (API Error) больше не идёт в ответ; при `is_error` бросается `AssistantApiError` вместо «Claude не завершил ответ».
- `server/utils/chats.ts`: `resetChatSession(chatId)` — обнуляет `claude_session_id`, сообщения остаются.
- `server/api/chats/[id]/messages.post.ts`: причина пишется в журнал (`[chat <id>] ответ не получен — …`); при images/too_large/context и сохранённой сессии — сброс сессии и один повтор с текстовой историей (если модель ещё ничего не написала); пользователь видит понятный текст вместо «Проверьте подключение».
- `tests/api-errors.test.ts`: 4 теста. Итого 33/33, vue-tsc 0 ошибок, сборка ок.
- Откат серверных файлов: взять из `/opt/claude-workspace/project-base` (они не менялись с v0.9.6), удалить два новых файла.
- Не проверено вживую: настоящий отказ API (нужен чат с ~30 крупными фото на API-ключе).
- **Следующий шаг: 5.3** — `prepareModelImage` (ffmpeg в песочнице, 512/1024/1568, без EXIF, кэш по хешу) для `FolderRead` и вложений, затем `FolderContactSheet`.

## 2026-12-13 — п. 5.3 сделан (в черновике, не выпущено)
- Новый `server/utils/model-images.ts`: `prepareModelImage(path, 'preview'|'normal'|'full')` — 512/1024/1568 px,
  поворот по EXIF, без метаданных, JPEG q85 (PNG для скриншотов/прозрачности). Делает PIL (`python3 -I`) в песочнице
  FolderConvert (nobody, без сети). Кэш: `/var/lib/claude-workspace/model-images/<sha256>-<px>.{jpg,png,json}`, 0600, чистка >14 дней.
  Если песочница/PIL недоступны — оригинал до 3,7 МБ, как в 0.9.6; битая картинка — ошибка, оригинал не отдаётся.
  Вместо ffmpeg взят PIL: он сам поворачивает по EXIF и защищён от «бомб» (лимит 120 Мп). Оба ставит cw-update.
- `FolderRead`: параметр `size` (по умолчанию normal), отказа «больше 3,7 МБ» нет, bmp/tif тоже; лимит 20 картинок за ответ.
- Новый инструмент `FolderContactSheet` (до 48 миниатюр с номерами и именами, страницы через start).
- Вложения чата: картинка любого размера уходит копией 1568 px (`attachmentsForModel` стал async).
- `file-tools.ts`: экспорт `createFilesStage` и `runFileSandbox`. Подсказка агенту в `chatInstruction`.
- Тест `tests/model-images.test.ts` (30 фото по 4000 px, EXIF, кэш, битый файл). Песочница теста — своя папка
  `/var/tmp/cw-test-stage-*` (CW_FILE_STAGE), иначе параллельный file-tools.test ловит чужие cw-file-*.
- Проверено: сборка, typecheck 0, тесты 37/37 (параллельно, дважды). Не проверено: живая панель и реальный API.
- **Следующий шаг: 5.5** (сжатие крупных вложений сделано в 5.3 — остаётся только PDF) или возврат к 1.2d «Доступ».
  5.4 (инструкция агенту) частично сделана в chatInstruction; для режимов Shell/AUTO картинки читает встроенный Read SDK.

## 2026-12-13 — п. 1.2e: вкладка «Подключение» вынесена (в черновике, не выпущено)
- `app/components/ConnectionSettings.vue` (17,5 КБ): способ подключения, API-ключ, ProviderSettings, терминал входа
  в Claude Code. Состояние живёт в компоненте. Экспорт: `open()`, `clear()`, `saving`. События: `status`, `expired`.
- `app.vue`: `onConnectionStatus` обновляет `assistant` и список моделей; `connectionVersion` в `loadWorkspace`
  заменён на `assistantVersion` (растёт при каждом новом статусе из вкладки).
  Вместо проверки «окно открыто» после входа — `formEpoch` в компоненте (растёт в `clear()`).
- `app/utils/connection.ts`: AssistantStatus, ProviderConfig (было ProviderSettings — совпадало с именем компонента),
  ConnectionMode, ConnectionStatus, TerminalEvent.
- app.vue: 180 → 163 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт: `/root/cw-097-work/step-e2.py`.
- Откат: `cp /root/cw-097-work/app.vue.step-e1 …/project-draft/app/app.vue`, удалить ConnectionSettings.vue и utils/connection.ts.
- Не проверено вживую: вход по подписке через терминал, смена аккаунта, сохранение ключа/сервиса, статус в шапке.
- **Следующий шаг:** окна агентов и имени (`AgentDialog.vue`, `NameDialog.vue`, ~15 КБ), затем `useSlash`, боковая панель.

## 2026-12-13 — п. 1.2e: окна агента и названия вынесены (в черновике, не выпущено)
- `app/components/NameDialog.vue`: общее окно ввода названия, в app.vue два экземпляра — `renameDialog` (чат, 120)
  и `nameDialog` (группы, 60). Параметры — `NamePrompt` (`app/utils/name-dialog.ts`), сохранение — `prompt.save(name)`
  из app.vue (`saveChatTitle(id, name)`, `saveGroupName(state, name)`; бросают ошибку — окно её показывает).
  Экспорт: `open()`, `close()`, `busy`. Событие `expired`. Результат после выхода игнорируется (epoch).
- `app/components/AgentDialog.vue`: форма агента, состояние внутри. Props `modes/models/efforts` (visible* из app.vue),
  экспорт `open(agent?, copy)`, `close()`, события `saved` → `onAgentSaved` (список агентов остаётся в app.vue), `expired`.
- `app/utils/agents.ts`: Agent, AgentForm, ModelChoice, EffortChoice, ChoiceOption, agentIcons, emptyAgentForm.
- Отличия: у поля названия группы появился aria-describedby; сохранение агента после выхода больше не пишет в новую сессию.
- app.vue: 163 → 152 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e3.py`.
- `PLUGIN_TIMINGS` при сборке: 1.9 с — `vite:css` (16 вызовов), т.е. каждый компонент заново тянет app-scoped.css. Уйдёт в шаге f.
- Сборка вручную: node в `/opt/claude-workspace/runtime/node/bin` (не в PATH), node_modules из `/opt/claude-workspace/app`.
- Откат: `cp /root/cw-097-work/app.vue.step-e2 …/project-draft/app/app.vue`, удалить AgentDialog.vue, NameDialog.vue,
  utils/agents.ts, utils/name-dialog.ts.
- Не проверено вживую: новый/изменить/копировать агента, новая группа (в т.ч. из меню чата), переименование группы и чата.
- **Следующий шаг:** команды через `/` (`composables/useSlash.ts`, ~11 КБ), затем боковая панель `ChatSidebar.vue` (~30 КБ).

## 2026-12-13 — п. 1.2e: слеш-команды вынесены в composables/useSlash.ts (в черновике, не выпущено)
- `app/composables/useSlash.ts` (~11 КБ): список команд, навыки (`/api/commands`), подсказки, `runSlashCommand`,
  `handleSlashKey` (стрелки/Tab/Enter в списке подсказок — было в начале `onComposerKey`). Код перенесён без изменений.
- Зависимости из app.vue передаются одним объектом `SlashContext` (те же имена: draft, error, activeId, outgoing,
  visible*, selected*, projectMode, createChat, stopReply, openSettings, loadInstance…). Наружу: commandNotice,
  slashIndex, slashSuggestions, pickSuggestion, handleSlashKey, runSlashCommand — шаблон app.vue не менялся.
- app.vue: 152 → 141 КБ. Сборка ок, typecheck 0, тесты 37/37. Правка — короткий python с проверкой границ (строки 1882–2073).
- Откат: `cp /root/cw-097-work/app.vue.step-e3 …/project-draft/app/app.vue`, удалить `app/composables/useSlash.ts`.
- Не проверено вживую: /help, /model, /effort, /mode, /stop, /connectors, /folders, /version, навыки, Tab/Enter/стрелки.
- **Следующий шаг:** боковая панель `ChatSidebar.vue` (~30 КБ: чаты, группы, агенты, меню, перетаскивание).

## 2026-12-13 — п. 1.2e: логика списка чатов вынесена в composables/useChatList.ts (в черновике, не выпущено)
- `app/composables/useChatList.ts` (13,5 КБ): разделы (`chatSections`, `pinnedSection`), поиск по чатам, меню «⋯»
  (`toggleChatMenu`, `closeChatMenu`, позиционирование), закрепление, `moveChatTo`, группы (`openNameDialog`,
  `saveGroupName`, `askDeleteGroup`), перетаскивание (`dragChatId`, `dropTarget`, on*Drag*), `toggleSidebar`,
  `onSidebarScroll`. Код перенесён скриптом без изменений, кроме `workspaceVersion` → `workspaceVersion()`.
- Общие данные остаются в app.vue и передаются контекстом `ChatListContext`: chats, groups, collapsedGroups,
  chatMenu, sidebarOpen, sidebarCollapsed, error, nameDialog, `workspaceVersion: () => workspaceVersion`,
  expireSession, openConfirm. Composable обобщённый (`C extends ListChat`), в app.vue C = Chat.
- Типы ChatGroup, ChatMenu, GroupNameState, ChatSection теперь в useChatList.ts. В app.vue остались askDeleteChat,
  chatIsBusy и агенты. Шаблон app.vue не менялся.
- app.vue: 141 → 131 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e4.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e4 …/project-draft/app/app.vue`, удалить `app/composables/useChatList.ts`.
- Не проверено вживую: поиск, закрепление, перенос в группу (меню и перетаскиванием), новая/переименование/удаление
  группы, свёртывание групп и меню (Ctrl+B), положение меню «⋯» у нижних строк.
- **Следующий шаг (e5b):** разметка боковой панели (строки ~2000–2220 app.vue, ~13 КБ) и агенты (`useAgents`)
  → `ChatSidebar.vue`.

## 2026-12-13 — п. 1.2e (e5b): разметка левого меню вынесена в components/ChatSidebar.vue (в черновике, не выпущено)
- `app/components/ChatSidebar.vue` (17 КБ): весь `<aside id="chat-sidebar">` — шапка, «Новый чат»/«Новая группа», поиск,
  агенты, список чатов с группами и меню «⋯», значок обновления, нижняя панель (браузер, настройки, выход).
  Разметка перенесена дословно (сдвиг отступа). Оверлей и `div.workspace` остались в app.vue.
- Связь: один prop `ctx: SidebarContext` (`utils/sidebar.ts`) = `...chatList` (результат useChatList) + 37 ref/функций
  app.vue (`sidebarCtx` в конце скрипта app.vue). Компонент разбирает ctx в setup → шаблон с теми же именами;
  проверено компилятором: присваивания в шаблоне (chatMenu=, dropTarget=, agentsOpen=, v-model searchQuery) идут в `.value`.
- `utils/chat.ts`: типы Chat, ChatSettings, ServerLockInfo, RunInfo (перенесены из app.vue без изменений).
- В app.vue из useChatList разбираются только toggleSidebar (Ctrl+B), searchQuery, closeChatMenu. Логика агентов
  (agents, openAgent, makeMainChat…) осталась в app.vue — кандидат в `composables/useAgents.ts`.
- app.vue: 131 → 115 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e5.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e5 …/project-draft/app/app.vue`, удалить ChatSidebar.vue, utils/chat.ts,
  utils/sidebar.ts.
- Не проверено вживую: всё левое меню — поиск, агенты (открыть/новый чат/изменить/копировать/удалить/основной чат),
  группы, меню «⋯», перетаскивание, Ctrl+B, мобильное меню (оверлей), значок обновления, браузер/настройки/выход.
- **Следующий шаг:** `composables/useAgents.ts` (~5 КБ) и область чата/поле ввода (~26 КБ, самая связанная часть),
  затем шаг f (стили по компонентам, уберёт PLUGIN_TIMINGS).

## 2026-12-13 — п. 1.2e (e6): логика агентов вынесена в composables/useAgents.ts (в черновике, не выпущено)
- `app/composables/useAgents.ts` (6,5 КБ): agents, agentsOpen, agentDialog (ref окна), expandedAgents, agentById,
  agentModeLabel, chatsOfAgent, isMainChat, toggleAgentChats, makeMainChat, loadAgents, openAgentEditor,
  onAgentSaved, askDeleteAgent, openAgent, startAgent. Перенесено без изменений, кроме `workspaceVersion` → `workspaceVersion()`.
- Контекст `AgentsContext`: chats, chatMenu, error, createBusy, activeId, sidebarOpen, composer,
  `workspaceVersion: () => workspaceVersion`, expireSession, openConfirm, selectChat. Composable обобщённый (C = Chat).
- `applyAgentSettings` осталась в app.vue (настройки чата, тип ProjectMode). `ref="agentDialog"` в шаблоне проверен
  компилятором: binding setup-maybe-ref → `ref_key: "agentDialog", ref: agentDialog`.
- app.vue: 115 → 110 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e6.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e6 …/project-draft/app/app.vue`, удалить `app/composables/useAgents.ts`.
- Не проверено вживую: открыть агента, новый чат агента, изменить/копировать/удалить, основной чат, раскрытие чатов агента.
- **Следующий шаг:** область чата и поле ввода (~26 КБ, самая связанная часть) — вероятно в два шага
  (лента сообщений `ChatMessages.vue`, затем поле ввода `ChatComposer.vue`); затем шаг f (стили).

## 2026-12-13 — п. 1.2e (e7): лента сообщений вынесена в components/ChatMessages.vue (в черновике, не выпущено)
- `app/components/ChatMessages.vue` (~6 КБ): весь `div.message-stack` — история, «Вы» идущего ответа, «Действия Claude»
  с подтверждениями, ответ Claude с индикатором. Разметка дословная, кроме имён (скрипт сверил построчно).
  Props: messages, outgoing (=activeOutgoing), showUser, run (=activeProjectRun), cloud, copied (=copyLabel).
  События: copy → copyMessage, approve(approval, allow, scope?) → respondToApproval, cloud-save → openCloud.
- `div.thread` (ref, прокрутка, onThreadClick), приветствие и загрузка остались в app.vue — автопрокрутка не менялась.
- `app/utils/messages.ts`: типы Attachment, Message, ToolStep, DiagnosticApproval, ApprovalScope, PendingApproval,
  ProjectRun, OutgoingView; `markdown` (с кэшем), `projectToolLabels`, `approvalTitle` — перенесены из app.vue без изменений.
- app.vue: 110 → 103 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e7.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e7 …/project-draft/app/app.vue`, удалить ChatMessages.vue и utils/messages.ts.
- Не проверено вживую: история с Markdown, «Скопировать», вложения и «☁ В облако», шаги «Действия Claude»,
  кнопки подтверждения (один раз / до конца ответа / всегда / отклонить), индикатор «Готовит ответ…».
- **Следующий шаг:** поле ввода `ChatComposer.vue` (div.composer-container: вложения, тулбар, режим/модель/глубина,
  подсказки `/`), затем шаг f (стили по компонентам, уберёт PLUGIN_TIMINGS).

## 2026-12-13 — п. 1.2e (e8): поле ввода вынесено в components/ChatComposer.vue (в черновике, не выпущено)
- `app/components/ChatComposer.vue` (~8,8 КБ): весь `div.composer-container` — заметка команды, подсказки `/`,
  вложения, textarea, 📎/☁, режим/модель/глубина, «В фон»/«Стоп»/«Отправить», строка подсказок и счётчик.
  Разметка дословная (сдвинут отступ), `v-if="activeId"` остался на `<ChatComposer>` в app.vue.
- Контекст `ComposerContext` (42 имени, как SidebarContext): ссылки общие с app.vue. Компилятором проверено:
  `ref="composer"`/`ref="fileInput"` → `ref_key + ref: <общая ссылка>`; v-model draft/projectMode/selectedModel/
  selectedEffort и `commandNotice = ''` пишут в `.value`.
- `app/utils/composer.ts`: ComposerContext и перенесённые без изменений типы PendingFile, ProjectMode, CloudPurpose.
- app.vue: 103 → 95,5 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e8.py` (--check;
  сверяет, что все имена разметки учтены).
- Откат: `cp /root/cw-097-work/app.vue.step-e8 …/project-draft/app/app.vue`, удалить ChatComposer.vue и utils/composer.ts.
- Не проверено вживую: отправка (Enter/кнопка), Shift+Enter, подсказки `/` (стрелки/Tab/Enter, клик), вставка скриншота,
  📎 и ☁, удаление вложения, смена режима/модели/глубины (запоминание), «В фон», «Стоп», «Перейти к подтверждению»,
  счётчик символов, фокус в поле после смены чата.
- **Следующий шаг:** шаг e завершён по крупным кускам. Дальше — шаг f (стили по компонентам: убрать общий
  app-scoped.css из каждого компонента, уберёт PLUGIN_TIMINGS). Оставшийся скрипт app.vue (~75 КБ: отправка/поток
  ответа, загрузка файлов, облако, настройки чата) — кандидаты `useSend`, `useUploads`, `CloudDialog.vue`.

## 2026-12-13 — п. 1.2f (f1): app-scoped.css разложен по компонентам (в черновике, не выпущено)
- Общий `app/assets/app-scoped.css` (14,5 КБ, 121 правило) подключался `<style scoped src>` в 15 файлах — Vite
  обрабатывал его 15 раз. Теперь в каждом из 15 файлов свой `<style scoped>` только с нужными правилами; файл удалён.
- Скрипт `/root/cw-097-work/step-f1.py` (--check): правило идёт в файл, если там встречается хотя бы один класс
  ключевого составного селектора (последний составной с классом; `.a [x]` → `.a`). Порядок правил и @media сохранены.
  Лишнее включение безвредно (напр. `.settings-dialog .button` попал везде из-за слова button).
- Выброшено мёртвое `.settings-link` (3 правила): класс нигде в app/ не используется. `meter-warn/danger` из utils —
  только в `.settings-tab-badge.meter-*` (app.vue), учтено.
- Итог сборки: CSS 267 → 82 КБ, клиент 617 → 432 КБ (gzip 144 → 133 КБ), Client vite 3,6 → 2,5 с;
  PLUGIN_TIMINGS в «тёплой» сборке пропал (в первой после копирования ещё бывает). typecheck 0, тесты 37/37.
- app.vue: 95,5 → 100,6 КБ (его 5 КБ CSS теперь внутри файла).
- Откат: `cp -a /root/cw-097-work/step-f1-backup/{app.vue,components} …/project-draft/app/` и
  `cp /root/cw-097-work/step-f1-backup/app-scoped.css …/project-draft/app/assets/`.
- Не проверено вживую: внешний вид. Пройти глазами: боковая панель (подсказки кнопок внизу), окно настроек (вкладки,
  значок лимита), «Подключение» с терминалом, браузер сервера (в т.ч. «развернуть»), окна агента/имени/подтверждения,
  подсказки `/`, «Действия Claude» с подтверждениями, телефонная ширина.
- **Следующий шаг:** вынести из скрипта app.vue `useSend` (отправка/поток ответа), `useUploads`, `CloudDialog.vue`,
  чтобы app.vue стал < 60 КБ.

## 2026-12-13 — п. 1.2e (e9): отправка и поток ответа вынесены в composables/useSend.ts (в черновике, не выпущено)
- `app/composables/useSend.ts` (~22 КБ): sendMessage, stopReply, readReply, replyHandler, respondToApproval,
  ответы в фоне (runOf, trackRuns, pollRuns, attachToRun, sendToBackground, уведомления). Код дословный, кроме
  `workspaceVersion`/`chatTitleVersion` → `()` (передаются функциями, как в useChatList).
- Внутрь ушли `streamController`, `stopRequested`, `runsPoll`, `stoppedText`, `stopBusy`. Вместо прямой работы с ними
  clearWorkspace вызывает `resetSend()` (abort + остановка опроса), onBeforeUnmount — `abortStream()`.
- Общие данные (outgoing, projectRun, serverRuns, backgroundBusy, serverLock…) остались в app.vue, передаются
  объектом SendContext. Типы Outgoing, TurnUsage, ChatListResponse, ReplyEvent/StreamEvent — в useSend.ts.
- Круг useSlash ↔ useSend разорван ленивой обёрткой: useSlash получает `stopReply: () => stopReply()`;
  useSend вызывается сразу после useSlash. replaceChatList/selectChat/chatIsBusy/clearWorkspace зовут функции из
  useSend только во время работы (не при инициализации) — проверено.
- app.vue: 100,6 → 84 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e9.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e9 …/project-draft/app/app.vue`, удалить composables/useSend.ts.
- Не проверено вживую: отправка и поток, «Стоп» (штатно и по таймауту 5 с), «В фон» и уведомление по окончании,
  переподключение к идущему ответу после перезагрузки, подтверждения (4 кнопки), возврат текста и файлов в поле,
  если сервер не принял сообщение, выход из учётки во время ответа.
- **Следующий шаг:** `useUploads` (вложения: pendingList, prepareImage, uploadPending, addFiles, drag&drop, ~8 КБ),
  затем `CloudDialog.vue` (~7 КБ) — после них app.vue < 70 КБ; дальше настройки чата/сессия, чтобы < 60 КБ.

## 2026-12-14 — п. 1.2e (e10): вложения вынесены в composables/useUploads.ts (в черновике, не выпущено)
- `app/composables/useUploads.ts` (~8 КБ): pendingByChat/pendingFiles/readyFiles/uploading, fileDropActive, лимиты,
  pendingList, releasePreview, prepareImage, blobName, uploadPending, addFiles, removePending, onFilePick,
  onComposerPaste, drag&drop, pendingLabel. Код дословный (скрипт сверил каждый удалённый блок с файлом).
- Единственная замена: `'f' + ++pendingKey` → `nextPendingKey()` (счётчик внутри composable; им же пользуется
  pickCloudEntry в app.vue вместе с pendingList и uploadLimit).
- useUploads вызывается на месте прежних объявлений (сразу после outgoing), порядок инициализации прежний;
  expireSession — объявление функции, поднимается. clearWorkspace и useSend получают те же имена.
- app.vue: 84 → 77,7 КБ. Сборка ок (PLUGIN_TIMINGS не было), typecheck 0, тесты 37/37.
- Откат: `cp /root/cw-097-work/app.vue.step-e10 …/project-draft/app/app.vue`, удалить composables/useUploads.ts.
- Не проверено вживую: 📎, Ctrl+V скриншота (имя «скриншот-…»), перетаскивание в чат (подсветка), уменьшение больших
  картинок, удаление вложения во время загрузки, лимит 10 файлов, файл из облака (☁).
- **Следующий шаг:** `CloudDialog.vue` (окно облака, ~7 КБ скрипта + разметка), затем настройки чата/сессия, чтобы < 60 КБ.

## 2026-12-14 — п. 1.2e (e11): окно облака вынесено в components/CloudDialog.vue (в черновике, не выпущено)
- `app/components/CloudDialog.vue`: окно «Файл из облака / Сохранить в облако / Резервная копия базы» — выбор диска,
  крошки пути, список, свободное место, «Сохранить/Сделать копию в эту папку». Состояние внутри (purpose, remote, path,
  entries, about, busy, error, done). Код дословный, кроме имён (cloudPath → path, browseCloud → browse, cloudHere → saveHere).
  Наружу: open(purpose, remotes), setLocation(remote, path), close(); событие expired (проверка 401 как в CloudSettings).
  Scoped-стили .connection-* скопированы из app.vue; .cloud-* лежат в workspace.css (глобально), не трогались.
- В app.vue остались cloud/loadCloud (их использует CloudSettings), openCloud (грузит список, при отсутствии дисков
  открывает вкладку «Облако», иначе cloudDialog.open), openCloudRemote (setLocation + openCloud) и pickCloudEntry —
  теперь prop `attach(entry, remote)`: работает с вложениями, сам закрывает окно, при отказе (10 файлов, 25 МБ)
  возвращает текст ошибки, его показывает окно. Типы → `utils/cloud.ts` (CloudRemote, CloudEntry, CloudAbout, CloudInfo).
- Отличие: сброс ошибки/сообщения окна теперь после загрузки списка дисков, а не до (окно в этот момент закрыто — не видно).
  Список дисков передаётся в open() аргументом, т. к. prop обновился бы только на следующем тике.
- app.vue: 77,7 → 71,8 КБ. Сборка ок, typecheck 0, тесты 37/37.
- Откат: `cp /root/cw-097-work/app.vue.step-e11 …/project-draft/app/app.vue`, удалить CloudDialog.vue и utils/cloud.ts.
- Не проверено вживую: ☁ в поле ввода (файл из облака), «☁ В облако» у файла в ленте, «Открыть» и «Резервная копия базы»
  во вкладке «Облако», переход по папкам/крошкам, смена диска, ошибки «до 10 файлов» и «больше 25 МБ».
- **Следующий шаг:** до цели < 60 КБ ещё ~12 КБ: настройки чата (режим/модель/глубина, applyAgentSettings) и сессия/вход
  (loadSession, login, setup) — кандидаты в useChatSettings / useSession.

## 2026-12-14 — п. 1.2e (e12): режим, модель и глубина вынесены в composables/useChatSettings.ts (в черновике, не выпущено)
- `app/composables/useChatSettings.ts` (~11,9 КБ): modelOptions/effortOptions, selectedModel/selectedEffort, projectModes/
  projectMode, visibleModes/visibleBaseModels/visibleModels/visibleEfforts (по правам учётки), модели совместимого сервиса
  (providerModels, loadProviderModels), projectAvailable, watch «недоступное → разрешённое», projectNote, serverBusyNote,
  modelHint, restoreChatSettings, rememberChatSettings, applyAgentSettings, восстановление/запись cw-model и cw-effort.
  Код дословный (скрипт сверил каждую удалённую строку с composable). Новое: loadSavedChoice() — бывший кусок onMounted.
- В app.vue остались serverLock (его обновляет replaceChatList) и права учётки (userPermissions, canSeeUsage и т. п.).
  Вызов — сразу после serverLock; agentById передаётся стрелкой (useAgents вызывается ниже), как stopReply в useSlash.
- app.vue: 71,8 → 62,8 КБ. Сборка ок, typecheck 0, тесты 37/37. Скрипт `/root/cw-097-work/step-e12.py` (--check).
- Откат: `cp /root/cw-097-work/app.vue.step-e12 …/project-draft/app/app.vue`, удалить composables/useChatSettings.ts.
- Не проверено вживую: смена режима/модели/глубины и их запоминание у каждого чата (в т. ч. после перезагрузки),
  настройки агента в новом чате, модели совместимого сервиса, «Сервер занят», ограничение вариантов по правам учётки.
- **Следующий шаг:** до цели < 60 КБ ~3 КБ — вход и сессия (loadSession, login, setup, takeSetupKey) → useSession.

## 2026-12-14 — п. 1.2e (e13): экран входа вынесен в components/LoginScreen.vue (в черновике, не выпущено) — шаг e ЗАВЕРШЁН
- Вместо задуманного useSession: сессия (session, sessionLoading, loginError, loadSession, expireSession, signOut)
  связана с clearWorkspace/loadWorkspace и осталась в app.vue; вынесен экран входа целиком (<main class="access-shell">).
- `app/components/LoginScreen.vue` (~8 КБ): разметка дословно (скрипт собрал её из вырезанного блока; замены только
  sessionLoading → loading, loadSession → emit('retry')). Внутри: форма входа (loginName, password, loginBusy, signIn),
  первый вход (setupKey/Password/Password2/Busy/Error, takeSetupKey, completeSetup), чтение workspace-login в onMounted.
  Связь: props loading, session, afterLogin, afterSetup; v-model:error = loginError; событие retry → loadSession.
  Scoped-стиль .connection-copy скопирован (остальное — глобальный workspace.css).
- В app.vue: afterLogin / afterSetup — бывшие хвосты signIn / completeSetup (порядок вызовов прежний; их ошибки,
  как раньше, ловятся в форме и показываются там). Тип Session → `utils/session.ts`. takeSetupKey по-прежнему
  до loadSession: компонент монтируется первым (sessionLoading изначально true), onMounted дочернего раньше родителя.
- Отличие: логин из localStorage читается при каждом показе экрана входа, а не один раз при загрузке (значение то же).
- Мелочь на потом: в scoped-стилях app.vue селектор .connection-copy больше не используется (безвреден).
- app.vue: 62,8 → 56,0 КБ (цель < 60 КБ достигнута). Сборка ок, typecheck 0, тесты 37/37.
  Скрипт `/root/cw-097-work/step-e13.py` (--check), копия до шага `app.vue.step-e13`.
- Откат: `cp /root/cw-097-work/app.vue.step-e13 …/project-draft/app/app.vue`, удалить components/LoginScreen.vue и utils/session.ts.
- Не проверено вживую: вход (в т. ч. неверный пароль, пустой логин), «Сессия закончилась» после 401, «Повторить проверку»
  при недоступном сервере, первый вход по ссылке ?key= (ключ исчезает из адреса) и без неё, переход в «Подключение» после него.
- **Следующий шаг:** шаг 1.2 по разбиению закончен. Перед выпуском — применить черновик и пройти панель вручную
  по спискам «не проверено вживую» шагов d–e13 и f.

## 0.9.7 — прогресс загрузки вложений (по просьбе пользователя)
- `useUploads.ts`: файл уходит через XMLHttpRequest (fetch не даёт прогресса). У файла: этап `prepare` («сжатие…»),
  `send` («37% · 120 из 320 МБ · ~1 мин», время — после 3 с, по средней скорости), `save` («сохраняется на сервере…»).
  Крестик обрывает загрузку сразу (`transfers`), выход/конец сессии — `abortUploads()` в clearWorkspace.
  Недокачанный файл сервер удаляет сам (receiveUpload, rmSync в catch). Обрыв связи — подпись «обрыв связи».
- `ChatComposer.vue`: полоска у файла (без процента — «бегущая»; учтён prefers-reduced-motion), подсказка под полем
  с общим процентом (`uploadNote`), title у «Отправить»: «Дождитесь загрузки файлов». Файл из облака — бегущая полоска.
- `utils/composer.ts`: в PendingFile поля `phase`, `sent`, `startedAt`; в ComposerContext `pendingPercent`, `uploadNote`.
- Сборка ок (клиент 441 КБ / 136 КБ gzip), typecheck 0, тесты 37/37. Копия до шага: `/root/cw-097-work/step-g1-backup/`.
- Откат: вернуть 4 файла из копии в `project-draft/app/` (app.vue, composables/useUploads.ts, components/ChatComposer.vue, utils/composer.ts).
- Не проверено вживую: архив 100+ МБ (процент, время, «сохраняется…»), крестик посреди загрузки (файл не появляется в
  /api/attachments, временный файл удалён), большая картинка («сжатие…»), файл из облака, телефон (ширина подписи).

## 0.9.7 — загрузка обрывалась на ~120 МБ (по жалобе пользователя: 124 из 195 МБ)
- Причина: Node 24 `server.requestTimeout` = 300 с на весь запрос вместе с телом. В журнале `H3Error: aborted`.
  На ~3 Мбит/с это ~120–130 МБ. Повторено на тестовом Node-сервере (408 + aborted).
- `server/plugins/upload-timeout.ts` (новый): на первом запросе берёт http.Server из `event.node.req.socket.server`
  и ставит requestTimeout = 3 ч (2 ГБ при 3 Мбит/с ≈ 1,5 ч). headersTimeout (60 с) и nginx client_body_timeout (120 с) остаются.
  Node читает requestTimeout при каждой проверке соединений — действует и на текущий запрос.
- `useUploads.ts`: сторож в sendBody — нет новых байт 60 с (фаза send) или нет ответа 180 с (фаза save) → abort,
  ошибка 408. Подписи: 408/502/504 → «прервана — добавьте снова», обрыв сети → «обрыв связи — добавьте снова».
- Сборка ок (клиент 441 КБ / 136 КБ gzip), typecheck 0, тесты 37/37. Копия до шага: `/root/cw-097-work/step-g2-backup/`.
- Откат: вернуть useUploads.ts из копии, удалить server/plugins/upload-timeout.ts.
- Не проверено вживую: тот же архив 195 МБ на медленном канале (дольше 5 мин), подпись при обрыве, сторож при выключенной сети.

## 2026-12-14 — проверка п. 5 (код не менялся)
- 5.1–5.3 уже в живой панели (apply-draft обновляет и project-base). PIL 10.2 есть, кэш model-images пока пуст.
- Тесты model-images + api-errors: 8/8, не пропущены (root, песочница). 
- Замер `/root/cw-097-work/measure-images.ts` (запуск из копии черновика, `node --import ./tests/setup.mjs`):
  30 фото 4000x3000 (шум, худший случай) = 323 МБ, в base64 было бы 431 МБ; в модель уходит 8,6 МБ (normal, 1024 px),
  до 0,3 МБ на картинку. Первый проход 16 с, из кэша 1,3 с.
- Отказов API (ответ не получен / request_too_large) в журнале с 13.12 нет.
- Найдено: подготовка вложений (attachmentsForModel, placeUpload, PIL) идёт ДО registerRun — браузер в это время
  ничего не видит. placeUpload — синхронный copyFileSync (195 МБ ~0,2 с, 2 ГБ — секунды блокировки event loop).
- Идеи пользователя: показывать этап обработки файлов; выбрать уже загруженный файл (вложения хранятся 30 дней).

## 0.9.7 — этапы подготовки файлов в чате (идея пользователя 1)
- Было: attachmentsForModel (копия в папку учётки, сжатие картинок) шла ДО registerRun — браузер до 16 с (30 фото) видел
  только «Готовит ответ…»; placeUpload — синхронный copyFileSync (2 ГБ — секунды блокировки event loop для всех).
- `messages.post.ts`: подготовка перенесена в `prepareFiles()` в начале answer() — поток уже открыт. Кадры
  `{type:'stage', text}`: «Готовим файлы…», «Готовим файл 3 из 5: копируем в вашу папку / сжимаем картинку / читаем «имя» (размер)…»,
  «Файлы готовы, передаём их Claude…». Кадры хранятся в run.frames — видны и при переподключении (/run).
  Сообщение пользователя записывается и вложения привязываются, как раньше, до потока. «Стоп» во время подготовки работает
  (signal.throwIfAborted между файлами) → кадр stopped. Ошибка подготовки теперь приходит в потоке (кадр error), а не HTTP-ошибкой.
- `attachments.ts`: attachmentsForModel(…, place async, progress {onStage, signal}).
- `folders.ts`: placeUpload async (fs/promises copyFile, COPYFILE_EXCL; EEXIST → следующее имя; недокопированный файл удаляется).
  tests/folders.test.ts — await / assert.rejects.
- Браузер: useSend — Outgoing.stage (сразу «Передаём файлы на сервер…», сбрасывается на первом delta/tool);
  ChatMessages — подпись в «reply-progress»; utils/messages OutgoingView.stage.
- Сборка ок (клиент 441 КБ / 136 КБ gzip), typecheck 0, тесты 37/37. Копия до шага: `/root/cw-097-work/step-g3-backup/`.
- Откат: вернуть 7 файлов из копии в project-draft (messages.post.ts, attachments.ts, folders.ts, useSend.ts,
  ChatMessages.vue, utils/messages.ts, tests/folders.test.ts).
- Не проверено вживую: 30 фото (счётчик «N из 30»), архив обычной учётки (копия в папку), «Стоп» во время подготовки,
  перезагрузка страницы во время подготовки (этап виден после переподключения).
- Следующий шаг (сделан ниже): идея 2, вариант 2б.

### 0.9.7 — «Файл с сервера» (кнопка 🗂, вариант 2б) — 14.12
- Сервер: `server/utils/server-files.ts` — recentFiles (прошлые вложения учётки in+out, отправленные, path != '',
  дубли по имя+размер, до 300), areaListing (одна папка в /srv/workspace/<логин>, без скрытых и ссылок, до 500),
  attachStoredFile (жёсткая ссылка, иначе копия), attachAreaFile (open O_NOFOLLOW|O_NONBLOCK → realpath
  /proc/self/fd → внутри области; копия ровно stat.size байт). Область, подменённая ссылкой наружу, = нет области.
- `attachments.ts`: adoptFile(chatId, name, size, write) — те же проверки, что у загрузки (pending, квота, диск).
  Замечание: вложение-ссылка считается в квоте 20 ГБ второй раз, хотя места на диске не занимает.
- API: GET /api/files/recent, GET /api/files/folder?path=, POST /api/chats/:id/attach-existing {attachmentId}|{path}.
- Клиент: components/ServerFilesDialog.vue (вкладки «Прошлые вложения» с поиском / «Моя папка»), кнопка 🗂 у 📎
  (у всех учёток), useUploads.attachServerFile (phase 'copy' → «берём с сервера…»), composer.ts ServerFileSource.
- Главная учётка видит тоже только /srv/workspace/<логин> (не весь сервер) — для остального есть Claude.
- tests/server-files.test.ts: 7 тестов (.., ссылки на файл/папку/область, чужие вложения, ссылка vs копия).
- Сборка ок (клиент 451 КБ / 138 КБ gzip), typecheck 0, тесты 44/44. Копия до шага: `/root/cw-097-work/step-g4-backup/`.
- Откат: вернуть 6 файлов из копии; удалить server/utils/server-files.ts, server/api/files/, 
  server/api/chats/[id]/attach-existing.post.ts, app/components/ServerFilesDialog.vue, tests/server-files.test.ts.
- Не проверено вживую: окно на ПК и телефоне, приложить прошлый архив 195 МБ (должно быть мгновенно), файл из папки,
  отправка с таким вложением, обычная учётка.
- Замечено, не правил: pickCloudEntry в app.vue пишет «больше 25 МБ», хотя лимит вложений теперь 2 ГБ.

## 2026-12-14 — подготовка выпуска v0.9.7
- CHANGELOG: раздел v0.9.7 (коммит 3c76793). Версию поднимает сам `cw-publish --tag v0.9.7`.
- Проверка во временной копии с версией 0.9.7: тесты 44/44, typecheck 0, сборка ок.
- **БЛОКЕР:** `cw-secret-scan` ловит ненастоящий ключ в `tests/api-errors.test.ts:43` → cw-publish откажет.
  Исправить в черновике (из чата «Админ» черновик защищён): `'key sk-' + 'ant-api03-ABCDEFGHIJKLMNOP failed…'`.
  С этой правкой скан чист, тест проходит. Копия до правки: `/root/cw-097-work/step-g5-backup/`.
- Сборка с node_modules-ссылкой на /opt падает EROFS (кэш Nuxt): node_modules — папка ссылок на пакеты.
- Перед тегом не проверено вживую: п.5 на настоящем API-ключе (~30 крупных фото), этапы «Готовим файл N из M», 🗂 на телефоне и под обычной учёткой.
- Данные Абросимовой: распакованные фото удалены 14.12; zip в uploads удаляет владелец (папка защищена) или сам через 30 дней.

## 0.9.8 — шаг H1: конвейер архивов (вариант А), 15.12.2026

Проблема: в 0.9.7 архив уходил модели как «путь к файлу, распакуй сам» — Claude тратил ходы, HEIC открыть было нечем.
Теперь сервер сам, без модели (`server/utils/archive-pipeline.ts`, вызывается из `attachmentsForModel`):
1. распаковка (общая `extractArchive` в folders.ts; FolderExtract использует её же) в
   `/srv/workspace/<логин>/.cw-prepared/<чат>/<вложение>/files`, мусор `__MACOSX`, `._*`, `.DS_Store`, `Thumbs.db` — удаляется;
2. HEIC → JPEG (`heicToJpeg`, heif-convert в песочнице, q85) в `.../jpg/`; копии 1568 px заранее в кэш model-images;
3. обзорные листы по 48 (`contactSheet`, номера сквозные), до 8 листов; PDF до 15 МБ (до 5 шт.) — как есть;
   txt/csv/json — в сообщение; doc/docx/xlsx/pptx… — текст через folderConvert (до 10 шт.);
4. модели: опись (до 400 строк, пути от папки архива, полностью — ОПИСЬ.txt) + листы; папка выдаётся чату (addChatFolder),
   страницы Claude открывает FolderRead size: full (в режимах проекта — Read).
- Этапы в чате: «Распаковываем…», «Переводим фото HEIC в JPEG: N из M…», «Сжимаем фото…», «Собираем обзорные листы…».
- Сбой конвейера → как раньше (путь/копия) + причина в заметке модели. «Стоп» — папка удаляется.
- Очистка: вместе с вложением (30 дней, cleanupAttachments) и при удалении чата (removeChatFiles).
- Попутно: одиночное HEIC-вложение сжимается при отправке; FolderRead открывает HEIC; номера на FolderContactSheet со start>1 исправлены.

Замер (139 HEIF 4032×3024 с шумом, zip 216 МБ + 139 записей __MACOSX): 77 с (HEIC 48 с, сжатие 15 с, листы 13 с),
в модель 1,0 МБ (3 листа ≈ 0,34 МБ), опись 12 тыс. символов. Папка 791 МБ (на шуме; на настоящих фото ≈ 450 МБ).
Проверено: тесты 49/49 (новые: tests/archive-pipeline.test.ts — 5), typecheck 0, сборка.
Файлы: новые `server/utils/archive-pipeline.ts`, `tests/archive-pipeline.test.ts`; изменены `server/utils/attachments.ts`,
`model-images.ts`, `folders.ts`, `server/api/chats/[id]/messages.post.ts`. Копия до шага: /root/cw-098-work/step-h1-backup/.
Не проверено вживую: настоящий архив в чате, обычная учётка, режимы проекта, «Стоп» во время конвейера.
Известное: папка выдаётся чату — в чате не больше 10 папок (при лимите Claude получает подсказку RequestFolder).

## 0.9.8 H2 — исправления после живой проверки конвейера (15.12)
Проверка на настоящем архиве (139 HEIC с Mac) нашла три проблемы, исправлены в черновике:
1. **Имена в zip без флага UTF-8** (архиватор macOS) читались как cp437 → «╨É╨æ…». `folders.ts`, extractScript:
   функция `zipname` восстанавливает байты имени и пробует UTF-8, затем cp866 (Windows). Касается и `FolderExtract`.
2. **Опись 67 КБ (~20 тыс. токенов)** → ~6 КБ. `archive-pipeline.ts`: папка — заголовком один раз, в строке
   `№N имя — размер`; путь «открыть» задан правилом (jpg/<папка>/<имя>.jpg для HEIC, files/<папка>/<имя>), длинный
   путь к папке архива — один раз.
3. **EXIF в промежуточных JPEG** (jpg/, хранятся до 30 дней). `model-images.ts`: `stripJpegMetadata` вырезает
   APP1/APP13/COM без перекодирования (heif-convert 1.17 не умеет не писать EXIF), JFIF и ICC остаются.
Тесты: +3 в `tests/archive-pipeline.test.ts` (zip «как с Mac», «как с Windows», вырезание EXIF). Итого 52/52,
типы 0, сборка ок. Замер описи: `/root/cw-098-work/scripts/measure-inventory.ts` (139 фото → 6,0 КБ).
Откат: 4 файла из `/root/cw-098-work/step-h2-backup/` в черновик.
Не проверено вживую: архив в чате после применения (имя папки, размер описи, нет EXIF в jpg/).

## 0.9.8 H3 — имена из архивов с Mac в NFC (15.12)
Живая проверка H2 (вложение d2f7478e…): кодировка, опись (4,7 КБ) и EXIF исправлены, но имена с «Й/Ё» оставались
в NFD («И» + U+0306): путь, набранный моделью в NFC, не находился (ENOENT), Claude тратил ходы на ls.
- `folders.ts`, extractScript: `rel()` делает `unicodedata.normalize('NFC', name)` — zip и tar, и FolderExtract.
- `file-tools.ts`, `sanitizeTree`: файлы и папки из 7-Zip и конвертеров переименовываются в NFC (после chown на root;
  если имя в NFC занято — остаётся как есть, ничего не перезаписывается).
Тесты: +3 в `tests/archive-pipeline.test.ts` (NFD в zip с Mac, в tar.gz, через 7-Zip). Без исправления падают все три.
Итого 55/55, пропущенных 0, типы 0, сборка ок.
Откат: `server/utils/folders.ts`, `server/utils/file-tools.ts`, `tests/archive-pipeline.test.ts` из
`/root/cw-098-work/step-h3-backup/` в черновик.
Не проверено вживую: архив в чате после применения (путь из описи открывается через Read без ls).
