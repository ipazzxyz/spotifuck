<h1 align="center">
  <img src="docs/assets/spotifuck.png" width="128" height="128" alt=""><br>
  Spotifuck
</h1>

<p align="center"><strong>Музыка вне политики.</strong></p>

<p align="center">
  Локальный плеер для macOS на Rust с интерфейсом в стиле Spotify.<br>
  Работает без аккаунта, подписки и интернета.
</p>

<p align="center">
  <a href="https://github.com/ipazzxyz/spotifuck/releases/tag/v0.1.0-beta.1"><strong>Скачать 0.1.0 Beta 1</strong></a>
  &nbsp;·&nbsp; macOS 13+ &nbsp;·&nbsp; Apple Silicon
</p>

## Предыстория

В 2022 году после начала войны в Украине [Spotify приостановил работу в России](https://ru.themoscowtimes.com/2026/12/25/rossiyanam-nachali-massovo-otklyuchat-premium-podpiski-spotify-a815021). Многие слушатели стали оформлять Premium за рубежом. 25 декабря 2026 года [СМИ сообщили, что Spotify отменяет такие подписки из-за несовпадения регионов](https://t-j.ru/news/spotify-premium-cancelled/).

Три дня спустя Дональд Трамп [объявил об ударах США по Кубе](https://www.golosameriki.com/a/the-u-s-armed-forces-carried-out-strikes-on-cuba/8240848.html). Американским слушателям менять регион не пришлось — они по-прежнему могли [оформить Premium в своей стране](https://www.spotify.com/us/premium/).

Этот контраст и стал поводом создать Spotifuck. Музыка и плейлисты хранятся на компьютере, поэтому доступ к ним не зависит от региона аккаунта.

## Возможности

- Импорт файлов и папок, чтение тегов и обложек
- Поиск по трекам, исполнителям и альбомам
- Плейлисты, избранное, история прослушивания и очередь
- Настраиваемые боковые панели и разделы главной страницы

Поддерживаются MP3, FLAC, WAV, M4A (AAC и ALAC), Ogg Vorbis и AIFF без DRM. Интеграции с каталогом Spotify нет.

## Сборка

Для сборки нужны macOS 13 или новее, Command Line Tools for Xcode и стабильная версия Rust.

```sh
./bundle.sh
open dist/Spotifuck.app
```

Сборка подписывается локально. Для запуска в режиме разработки используйте `cargo run`.

## Хранение данных

Плеер сохраняет пути к аудиофайлам и оставляет оригиналы на месте. Медиатека, плейлисты, настройки и миниатюры обложек хранятся в `~/Library/Application Support/Spotifuck/`.

## Разработка

Ядро написано на Rust с использованием rodio, Symphonia и lofty. Окно приложения и системные диалоги реализованы на AppKit. Интерфейс из [ui/](ui/) работает в WebKit.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
node --test tests/*.test.cjs
```

Node.js нужен только для тестов интерфейса.
