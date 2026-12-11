# Donghae Overseas Sales Team — передача проекта

Сайт-справочник отдела зарубежных продаж Donghae Machinery & Aviation:
Products (характеристики), Error codes (коды ошибок), Diagnostic (лампы пульта), Orders (заказы запчастей), Invoice (проформы).

## Где что находится
| Что | Где |
|---|---|
| Код | GitHub `leejumpyo1/donghae` (private), ветка `main` |
| Хостинг | Cloudflare Worker `donghae` → https://donghae.guide1.workers.dev |
| Деплой | Workers Builds: каждый push в `main` деплоится автоматически |
| Данные заказов | Cloudflare KV namespace `donghae-orders` (binding `ORDERS`, id `36a7b79a43c24043b1dfbe954e1daa8b`) |
| PIN вкладки Orders | Secret `ORDERS_PIN` в настройках Worker (задаётся вручную в дашборде, в репозитории его нет) |
| PIN вкладки Invoice | Secret `INVOICE_PIN` (если не задан — работает `ORDERS_PIN`) |

## Файлы
- `index.html` — весь сайт (все вкладки, данные кодов ошибок, переключатель EN ⇄ 한).
- `sw.js` — офлайн-кэш. **При каждом изменении поднимать версию `dh-codes-vNN`** (сейчас v58), иначе телефоны покажут старую версию.
- `manifest.webmanifest` — установка как приложение (имя "Donghae Overseas Sales Team").
- `src/worker.js` — API заказов: `GET/PUT/DELETE /api/orders[/:id]`, `POST /api/import`. Заголовок `x-pin`.
- `src/orders.json` — начальные заявки (вшиты в Worker, наружу не отдаются). KV хранит всё, что менялось после.
- `vendor/xlsx.full.min.js` — SheetJS 0.18.5, читает Excel прямо в браузере.
- `wrangler.jsonc` — assets `./` (binding `ASSETS`), `run_worker_first: ["/api/*"]`, `keep_vars: true`, KV `ORDERS`.
- `.assetsignore` — что не публикуется (src, этот файл, служебное).

## Вкладка Orders
- Данные — выгрузка ERP «CS물품청구게시판현황» (.xlsx). Кнопка **Upload export** читает её в браузере и отправляет на `/api/import`.
- Правила разбора: строка заголовка с `전표일자-번호`; строки `취소` пропускаются; `수령완료` = пришло;
  первая строка комментария = клиент; страна по ключевым словам (뉴질랜드 NZ, 호주 AU, 사우디 SA, 중국 CN, 인도네시아 ID, 필리핀 PH, 태국 TH, 뉴칼레도니아 NC, 베트남 VN, 방글라데시 BD, 캄보디아 KH, 스리랑카 LK, 러시아 RU, 아르메니아 AM, 몽골 MN, 카자흐스탄 KZ, 말레이시아 MY, 코스타리카 CR, 리비아 / WONDER 21 LY);
  `PO`/`PI` номер; способ отправки: 장비적입 / 특송 / 항공 / DHL·FEDEX; `긴급` = срочно.
- Импорт только добавляет: новые заявки, новые галочки. Ручные отметки и место B/C/D (по умолчанию C) не трогаются.
- Отметка Shipped автоматически ставит Arrived и Packed.

## Вкладка Invoice
- `invoice.html` — отдельная страница (свой стиль и печать), показывается во вкладке через iframe. Только английский интерфейс.
- `src/invoice.js` — API: `GET /api/inv` (история + клиенты), `GET/PUT/DELETE /api/inv/r/:id`, `PUT /api/inv/cust`, `GET /api/inv/asset/sign|orig`.
- Подпись/печать и штамп ORIGINAL — в `src/inv-assets.js` (не публикуются, выдаются только с PIN). В `invoice.html` нет клиентов и цен.
- KV: `inv:r:<id>` (полный инвойс, краткая сводка в metadata), `inv:cust` (клиенты). Конфликт правок: сервер отвечает 409, если другой пользователь сохранил позже.
- Номер: `OSA/E-PI-0` + год + 3 цифры, вводятся вручную по журналу; R — ревизия.

## Перенос на другую учётную запись
1. **GitHub**: передать репозиторий (Settings → Transfer) или дать доступ новому аккаунту.
2. **Cloudflare**: в новом аккаунте создать Worker из репозитория (Workers Builds), создать KV namespace, вписать его id в `wrangler.jsonc`, добавить Secret `ORDERS_PIN`.
3. Перенести данные KV: экспорт ключей `o:*`, `index`, `inv:r:*`, `inv:cust` из старого namespace (`wrangler kv key list/get`) и запись в новый. Либо выгрузить всё через `GET /api/orders` и загрузить в новый через `POST /api/import`. Импорт переносит заявки и галочки, но не места B/C/D, поэтому лучше переносить ключи KV.
4. Новый адрес будет `donghae.<поддомен>.workers.dev`. Телефоны нужно переустановить.
5. Claude: подключить репозиторий в новом аккаунте. Этого файла достаточно, чтобы продолжить работу.

## Локальная проверка
```
npm i -D wrangler
echo "ORDERS_PIN=1234" > .dev.vars   # не коммитить
npx wrangler dev --local
```
