# MTP Terminal

Веб-терминал для графиков, индикаторов и котировок Т‑Инвестиций, Bybit и OKX. Два движка (Lightweight Charts и KLineChart), 13 таймфреймов, разметка, мультиграфик и линии MTP.

Форк [twilingway/mtp-twiling](https://github.com/twilingway/mtp-twiling), переделанный для постоянной работы на своём сервере и домене.

## Что изменено в форке

- **Серверный прокси Т‑Инвестиций на Bun.** Токен лежит на сервере (`.tbank` или `TBANK_TOKEN`), в браузер не попадает, интерфейс ключ не спрашивает. Корневой сертификат Минцифры уже встроен в Docker-образ.
- **Сборка и запуск на Bun.** Фронтенд и сервер (`dist/server.js`) собираются через `Bun.build`.
- **Склеенный фьючерс кофе `KC1!` по умолчанию.** История склеивается по экспирациям контрактов, живые цены и WebSocket идут с актуального фронт-контракта.
- **Линии MTP по умолчанию на любом графике** (основном и дополнительных панелях).
- **Настройки графиков пишутся в cookies браузера** (`SameSite=Lax`).
- **Минимум логов.** Docker-логи ограничены (`1m × 2` файла), сервер не пишет access-спам.

## Запуск в Docker

```bash
git clone https://github.com/alexqem/mtp-twiling.git && cd mtp-twiling
echo "t.ВАШ_READ_ONLY_ТОКЕН" > .tbank && chmod 600 .tbank
docker compose up -d --build
```

Терминал доступен на `http://127.0.0.1:5210/`.

Если файл с токеном лежит в другом месте, создайте `.env`:

```env
TBANK_TOKEN_FILE=/path/to/.tbank
PORT=5210
```

Обновление после `git pull`:

```bash
docker compose up -d --build
```

## Ручной запуск через PM2 (альтернатива Docker)

Нужны Bun 1.2+, PM2 и установленный в системе `Russian Trusted Root CA`:

```bash
bun install && bun run build
pm2 start ecosystem.config.cjs
```

Конфиг [ecosystem.config.cjs](ecosystem.config.cjs) отправляет stdout в `/dev/null` и пишет только ошибки в `logs/error.log`.

## Проксирование через Nginx

```nginx
location /api/tbank/ws {
    proxy_pass http://127.0.0.1:5210;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    proxy_buffering off;
}

location / {
    proxy_pass http://127.0.0.1:5210;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;
}
```

## Архитектура

- `src/config/constants.ts` и `server/constants.ts` — константы приложения, дефолтные индикаторы и настройки прокси.
- `src/services/chart-settings-cookie.ts` — сохранение настроек графиков и панелей в cookies.
- `server/` — Bun-сервер (статика + read-only прокси `MarketDataService`/`InstrumentsService` + склейка `KC1!`).
- `scripts/build.mjs` — сборка фронтенда и `dist/server.js` через `Bun.build`.

## Лицензии

Lightweight Charts и KLineChart — Apache 2.0 ([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), React — MIT. Торговые операции не поддерживаются.
