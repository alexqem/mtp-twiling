# MTP Terminal

Веб-терминал для графиков, индикаторов и котировок российского рынка (Т‑Инвестиции) и крипты (Bybit, OKX). Два движка графика — TradingView Lightweight Charts и KLineChart, 13 таймфреймов, разметка, мультиграфик и линии MTP.

Форк проекта [twilingway/mtp-twiling](https://github.com/twilingway/mtp-twiling), переделанный для постоянной работы на своём сервере и домене.

## Что изменено в форке

- **Серверный прокси Т‑Инвестиций на Bun.** Ключ читается на сервере (из файла `.tbank` или переменной `TBANK_TOKEN`) и не уходит в браузер. Интерфейс не спрашивает токен и работает сразу после открытия страницы. Сертификат Минцифры ставится один раз на сервере, а не на каждом устройстве.
- **Сборка и запуск через Bun.** Фронтенд (ESM + code splitting + worker) и сервер (`dist/server.js`) собираются через `Bun.build`.
- **Настройки графиков в cookies.** Таймфрейм, движок, палитра, индикаторы, язык, часовой пояс и настройки панелей пишутся в браузерные cookies (`SameSite=Lax`, с авто-разбиением при большом объёме) вместе с локальным хранилищем.
- **Линии MTP по умолчанию на любом графике.** Комбинированный слой MTP (0–640) включается сразу и на основном графике, и на всех дополнительных панелях.
- **Без привязки к чужим доменам.** Константы вынесены в `src/config/constants.ts` и `server/constants.ts`.

## Требования

- [Bun](https://bun.sh/) 1.2+
- Read-only токен Т‑Инвестиций (файл `.tbank` или переменная окружения `TBANK_TOKEN`)
- Корневой сертификат Минцифры (`Russian Trusted Root CA`), если на сервере его ещё нет — нужен для TLS к `invest-public-api.tbank.ru`

## Быстрый старт

```bash
bun install
bun run build
```

Положите read-only токен Т‑Инвестиций в `.tbank` (права `600`) или укажите путь через `TBANK_TOKEN_FILE`:

```bash
chmod 600 ~/.tbank
NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
  TBANK_TOKEN_FILE=~/.tbank \
  PORT=5210 \
  bun run start
```

Терминал поднимется на `http://127.0.0.1:5210/`.

## Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Интерфейс прослушивания |
| `PORT` | `5210` | Порт HTTP/WebSocket-сервера |
| `BASE_PATH` | *(пусто)* | Префикс пути, если приложение висит не в корне |
| `TBANK_TOKEN` | — | Токен Т‑Инвестиций напрямую (приоритет выше файла) |
| `TBANK_TOKEN_FILE` | `./.tbank`, затем `~/.tbank` | Путь к файлу с токеном |
| `NODE_EXTRA_CA_CERTS` | — | Путь к CA bundle с Russian Trusted Root CA |

## Деплой на свой домен (systemd + Nginx)

1. Добавьте корневой сертификат Минцифры в систему:
   ```bash
   curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt \
     -o /usr/local/share/ca-certificates/russian-trusted-root-ca.crt
   sudo update-ca-certificates
   ```
2. Заведите `systemd`-сервис, который запускает `bun run dist/server.js` с `NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt` и `TBANK_TOKEN_FILE=/path/to/.tbank`.
3. Проксируйте домен через Nginx на `127.0.0.1:5210` с поддержкой WebSocket (`Upgrade` / `Connection`) для `/api/tbank/ws`.

## Архитектура

- `src/config/constants.ts` — общие константы приложения, дефолтные индикаторы и настройки графиков.
- `src/services/chart-settings-cookie.ts` — хранение настроек графиков и панелей в cookies.
- `src/services/tbank-transport.ts` — транспорт Т‑Инвестиций (автоматически ходит через `/api/tbank/*`, когда токен настроен на сервере).
- `server/` — серверный бандл на Bun (`constants.ts`, `token.ts`, `tbank-proxy.ts`, `static.ts`, `index.ts`). Прокси пропускает только read-only сервисы `MarketDataService` и `InstrumentsService`.
- `scripts/build.mjs` — сборка браузерных бандлов и `dist/server.js` через `Bun.build`.

## Лицензии

Lightweight Charts и KLineChart — Apache 2.0 ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), React — MIT.
Торговые операции не поддерживаются — только котировки, графики и разметка.
