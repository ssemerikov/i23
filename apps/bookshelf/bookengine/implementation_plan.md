# План реалізації розширеного функціоналу Bookshelf

## Goal Description
Розширити існуючий беззалежнісний (pure Node.js + vanilla HTML/CSS/JS) веб-застосунок `apps/bookshelf` до повноцінної простої та **mobile-first** електронної бібліотеки з розмежуванням ролей (`admin`, `librarian`, `user`, плюс гостьовий перегляд), керуванням користувачами, повним набором полів книг, пошуком/фільтрацією, збереженням незавершених творів (чернеток), прикріпленням/завантаженням електронних файлів у `bookfiles/` та перемиканням між простим і розширеним переглядом кожної книги.

```mermaid
flowchart LR
    Guest["Гість (без входу)"] -->|GET published| Index["index.html (Каталог)"]
    User["User (Авторизований)"] -->|Власні чернетки + перегляд| Index
    Librarian["Librarian"] -->|Книги, чернетки, файли| LibPage["librarian.html"]
    Admin["Admin"] -->|Користувачі| AdminPage["admin.html"]
    Admin -->|Повний доступ| LibPage
    Login["login.html"] -->|POST /api/login| Server["books.js (HTTP + API)"]
    Index <-->|/api/books, /bookfiles| Server
    LibPage <-->|/api/books, /api/bookfiles| Server
    AdminPage <-->|/api/users| Server
```

---

## User Review Required
> [!NOTE]
> **Повна схема книги та розширення JSON:** У запиті згадано «згідно першого запису в `books.js`» — фактично перший розширений запис книги знаходиться у [books.json](file:///home/cc/Desktop/i23/apps/bookshelf/books.json#L2-L14) (`id`, `title`, `author`, `year`, `genre`, `description`, `publisher`, `pages`, `language`, `isbn`, `coverImage`), тоді як у [books.js](file:///home/cc/Desktop/i23/apps/bookshelf/books.js#L65-L77) описано структуру `users.json`. План використовує всі 11 полів першого запису `books.json` та додає 3 необов'язкових службових поля: `published` (`boolean`, за замовчуванням `true` для існуючих записів), `createdBy` (`username` автора чернетки) та `file` (ім'я файлу з `bookfiles/`).

> [!IMPORTANT]
> **Обліковий запис `guest` у `users.json`:** У [users.json](file:///home/cc/Desktop/i23/apps/bookshelf/users.json#L26-L31) запис `"username": "guest"` має `"role": "user"`, хоча у коментарі [books.js](file:///home/cc/Desktop/i23/apps/bookshelf/books.js#L75) зазначено, що `guest/guest` може лише переглядати книги. Щоб зберегти цю поведінку, неавторизовані відвідувачі та користувач із `username === "guest"` матимуть доступ лише на перегляд опублікованих книг, а звичайні авторизовані користувачі (`role === "user"` та `username !== "guest"`, наприклад `student`) зможуть створювати, редагувати й видаляти власні чернетки.

> [!WARNING]
> **Зберігання паролів та сесій (принцип максимальної простоти):** Для збереження повної сумісності з поточним `users.json` та відсутності зовнішніх npm-пакетів паролі продовжать зберігатися у `users.json`, а сесії триматимуться в пам'яті сервера (`Map`) через `HttpOnly` cookie `bookshelf_session` (`crypto.randomBytes`). Після перезапуску сервера активні сесії скидаються, і користувачам потрібно увійти повторно.

---

## Proposed Changes

### 1. Серверна частина (Backend API & Static Serving)

#### [MODIFY] [books.js](file:///home/cc/Desktop/i23/apps/bookshelf/books.js)
Реорганізувати маршрутизацію у невеликі чисті обробники без зовнішніх залежностей:
- **Автентифікація та сесії (2.1):**
  - `parseCookies(req)` та `sessions = new Map()` (`token -> { username }`) із `crypto.randomBytes(24).toString('hex')`.
  - `getCurrentUser(req)` — повертає актуальний об'єкт користувача з масиву `users` (якщо видалений або змінена роль — це одразу діє) або `null`.
  - `POST /api/login`: перевіряє `username` та `password` у `users.json`, встановлює `Set-Cookie: bookshelf_session=<token>; HttpOnly; SameSite=Lax; Path=/` та повертає `{ username, visiblename, role }`.
  - `POST /api/logout`: видаляє сесію та очищає cookie (`Max-Age=0`).
  - `GET /api/me`: повертає поточного користувача або `{ username: null, visiblename: 'Гість', role: 'guest' }`.
  - `POST /api/change-password`: зміна власного пароля для авторизованого користувача (крім `guest`).
- **Управління користувачами — тільки `admin` (2.2):**
  - `GET /api/users`: повертає список користувачів без поля `password`.
  - `POST /api/users`: додає користувача (`username`, `password`, `visiblename`, `role` ∈ `admin | librarian | user`), перевіряє унікальність `username`, зберігає у `users.json`.
  - `PUT /api/users/:username`: редагує `visiblename`, `role` та опціонально `password` (якщо переданий непорожнім). Забороняє знімати роль `admin` з останнього адміністратора.
  - `DELETE /api/users/:username`: видаляє користувача. Забороняє видаляти самого себе або останнього адміністратора.
- **Книги, фільтрація та чернетки (2.3, 2.4, 2.5):**
  - Розширити `Access-Control-Allow-Methods` на `GET, POST, PUT, DELETE, OPTIONS` і додати підтримку `PUT`.
  - Нормалізація запису книги `sanitizeBookInput(payload)` з підтримкою полів: `title`, `author`, `year`, `genre`, `description`, `publisher`, `pages`, `language`, `isbn`, `coverImage`, `file`, `published`.
  - `GET /api/books`:
    - Підтримка параметрів запиту: `q` (пошук по `title`, `author`, `genre`, `description`, `publisher`, `isbn`), `genre`, `language`, `hasFile` (`true`), `scope` (`published` | `drafts` | `all`), `page`, `limit` (за замовчуванням `5`, максимум `50`).
    - Правила видимості:
      - гість: тільки `book.published !== false`;
      - `user` (`!== 'guest'`): опубліковані + власні чернетки (`book.published === false && book.createdBy === user.username`);
      - `librarian` / `admin`: усі книги (опубліковані та всі чернетки).
    - Додати заголовок `X-Available-Genres` (або окремий легкий ендпоінт `GET /api/genres` — краще окремий `GET /api/genres`, щоб уникнути проблем з не-ASCII заголовками HTTP для українських жанрів!).
  - `POST /api/books`:
    - `librarian` / `admin`: створення опублікованої книги або чернетки.
    - `user` (`!== 'guest'`): примусово створює лише чернетку (`published: false`, `createdBy: user.username`).
    - Унікальність пари `(title, author)` перевіряється без урахування регістру.
  - `PUT /api/books/:id`:
    - `librarian` / `admin`: редагування будь-якої книги, включно з публікацією/зняттям з публікації (`published`).
    - `user` (`!== 'guest'`): редагування лише власної чернетки (`published === false && createdBy === user.username`), без можливості встановити `published: true`.
  - `DELETE /api/books/:id`:
    - `librarian` / `admin`: видалення будь-якої книги.
    - `user` (`!== 'guest'`): видалення лише власної чернетки.
- **Електронна бібліотека `bookfiles/` (2.6):**
  - `GET /api/bookfiles`: список файлів у `apps/bookshelf/bookfiles/` із розміром (для авторизованих користувачів окрім `guest`).
  - `POST /api/bookfiles`: потоковий запис бінарного тіла запиту з заголовком `X-Filename` (декодованим через `decodeURIComponent` + санітизація через `path.basename`, ліміт 25 МБ, дозволені розширення `.pdf`, `.epub`, `.txt`, `.fb2`, `.djvu`, `.doc`, `.docx`). Доступно для `librarian`, `admin` та авторизованого `user` (для чернеток).
  - `DELETE /api/bookfiles/:filename`: тільки `librarian` / `admin`; видаляє файл з `bookfiles/` (та за потреби відв'язує від книг).
  - `GET /bookfiles/:filename`: безпечна роздача файлу з `apps/bookshelf/bookfiles/` (захист від path traversal через `path.resolve`, підтримка MIME-типів `.pdf`, `.epub`, `.txt`, `.fb2`, `.djvu`; доступ перевіряється — файл має бути прив'язаний до опублікованої книги, або до чернетки поточного користувача, або запит робить `librarian`/`admin`).

---

### 2. Стилі та спільна клієнтська логіка (Mobile-First)

#### [MODIFY] [styles.css](file:///home/cc/Desktop/i23/apps/bookshelf/public/styles.css)
Переписати/розширити у **mobile-first** підході:
- Базові правила розраховані на екран 320px+: вертикальні форми, поля `font-size: 16px` (без автозуму на мобільних), кнопки висотою не менше `44px`, гнучка верхня панель навігації (`.topbar`), компактні картки книг (`.book-card`) і користувачів (`.user-card`).
- Стилі для розкривного розширеного перегляду (`details.book-details` або `.book-extra` із плавним показом метаданих, обкладинки та кнопки відкриття/завантаження файлу).
- Бейджі статусів (`.badge-draft` для чернеток, `.badge-file` для наявного файлу, `.badge-role` для ролей).
- Медіа-запити `@media (min-width: 640px)` для 2-колонкової сітки полів форми, горизонтальних фільтрів пошуку та компактного розміщення кнопок дій.

#### [NEW] [common.js](file:///home/cc/Desktop/i23/apps/bookshelf/public/common.js)
Спільний легкий модуль для всіх HTML-сторінок, щоб не дублювати код:
- `apiFetch(url, options)` — обгортка над `fetch` з `credentials: 'same-origin'` та єдиною обробкою JSON/помилок.
- `escapeHtml(value)` — захист від XSS при рендерингу полів книг та користувачів.
- `initNav(activePage)` — завантажує `/api/me`, малює верхній блок користувача, роль, дозволені посилання на сторінки (`index.html`, `librarian.html`, `admin.html`, `login.html`) та кнопку «Вийти».
- `renderBookCard(book, options)` — єдиний рендер картки книги з **простим** переглядом (назва, автор, рік, жанр, бейджі) та **розширеним** розкривним переглядом (`<details>`: опис, видавництво, сторінки, мова, ISBN, мініатюра обкладинки, посилання на файл з `bookfiles/`), а також слотом для кнопок дій (редагувати/публікувати/видалити) залежно від сторінки та прав.
- `showStatus(message, type)` — спільне відображення сповіщень.

---

### 3. Інтерфейсні сторінки (HTML + Page JS)

#### [MODIFY] [index.html](file:///home/cc/Desktop/i23/apps/bookshelf/public/index.html) & [app.js](file:///home/cc/Desktop/i23/apps/bookshelf/public/app.js)
- Прибрати вбудовану публічну форму додавання книги для гостей; замінити на:
  - Спільну навігаційну шапку (`#topbar`).
  - Панель пошуку та фільтрації (2.4): пошук за текстом (назва, автор, опис, ISBN), випадаючий список жанрів, чекбокс «Лише з електронним файлом», кнопка скидання.
  - Каталог опублікованих книг з пагінацією та простим/розширеним переглядом (2.7).
  - Секція **«Мої чернетки (незавершені твори)»** (2.5) — відображається лише авторизованому користувачу (крім `guest`): дозволяє створити, зберегти, завантажити файл або відредагувати/видалити власний неопублікований твір.

#### [NEW] [login.html](file:///home/cc/Desktop/i23/apps/bookshelf/public/login.html) & [login.js](file:///home/cc/Desktop/i23/apps/bookshelf/public/login.js)
- Проста форма входу (`username`, `password`) з підказкою щодо гостьового перегляду (`index.html`).
- Після входу перенаправляє користувача відповідно до ролі (`admin` -> `admin.html`, `librarian` -> `librarian.html`, `user` -> `index.html`).
- Якщо користувач уже авторизований — показує блок профілю, форму зміни пароля (`POST /api/change-password`) та кнопку виходу.

#### [NEW] [librarian.html](file:///home/cc/Desktop/i23/apps/bookshelf/public/librarian.html) & [librarian.js](file:///home/cc/Desktop/i23/apps/bookshelf/public/librarian.js)
- Доступна ролям `librarian` та `admin` (іншим показує повідомлення про обмежений доступ із посиланням на `login.html` / `index.html`).
- Повна форма додавання та редагування книги з усіма полями першого запису `books.json`:
  - `title`, `author`, `year`, `genre`, `publisher`, `pages`, `language`, `isbn`, `coverImage`, `description`;
  - перемикач статусу: «Опублікована книга» / «Незавершений твір (чернетка)»;
  - вибір існуючого файлу з `bookfiles/` АБО завантаження нового файлу з пристрою прямо у `bookfiles/` (2.6).
- Фільтр каталогу («Усі», «Опубліковані», «Чернетки», пошук), пагінація, простий і розширений перегляд (2.7), дії: «Редагувати», «Опублікувати / В чернетки», «Видалити».
- Секція керування файлами електронної бібліотеки `bookfiles/` (перегляд списку, завантаження нового файлу, видалення файлу).

#### [NEW] [admin.html](file:///home/cc/Desktop/i23/apps/bookshelf/public/admin.html) & [admin.js](file:///home/cc/Desktop/i23/apps/bookshelf/public/admin.js)
- Доступна тільки для ролі `admin`.
- Форма створення та редагування користувачів (`username`, `visiblename`, `role`, `password`) (2.2).
- Список користувачів із ролями та кнопками «Редагувати» й «Видалити».
- Швидкий перехід на `librarian.html` (для управління книгами, чернетками та файлами) та `index.html` через верхню навігацію.

---

## Verification Plan

### Automated Tests
Оскільки `package.json` наразі не має налаштованих тестів (`"test": "echo \"Error: no test specified\" && exit 1"`), після реалізації буде запущено інтеграційну перевірку через Node.js (вбудований модуль `node:test` або скрипт перевірки API, із тимчасовою копією чи відновленням стану `books.json` / `users.json` / `bookfiles/`):
1. `node --check /home/cc/Desktop/i23/apps/bookshelf/books.js` — перевірка синтаксису сервера.
2. Запуск локального сервера та перевірка HTTP API сценаріїв:
   - автентифікація (`admin`, `librarian`, `user`, `guest`, невірний пароль);
   - рольові обмеження (`401`/`403` для неавторизованих або недостатніх прав);
   - CRUD користувачів адміністратором + захист останнього адміністратора;
   - CRUD книг з усіма полями першого запису `books.json`;
   - пошук і фільтрація за текстом, жанром, наявністю файлу;
   - створення та ізоляція чернеток (`user` бачить лише власні чернетки і не може опублікувати; `librarian`/`admin` бачать усі та можуть публікувати);
   - завантаження, перегляд і роздача файлу в `bookfiles/` + захист від path traversal.

### Manual Verification
1. Запустити сервер: `npm start` у `/home/cc/Desktop/i23/apps/bookshelf`.
2. Відкрити браузер у режимі мобільного екрана (наприклад, 375x812) та десктопу:
   - `http://localhost:3000/` — перевірити перегляд гостей, пошук, фільтр за жанром і розкривання деталей книги (`Детальніше`) з посиланням на файл.
   - `http://localhost:3000/login.html` — увійти як `student`/`student`, створити незавершену чернетку і переконатися, що вона видна тільки `student` та персоналу, але не гостям.
   - Увійти як `library`/`library` -> `librarian.html`: відредагувати книгу з усіма полями, завантажити тестовий файл у `bookfiles/`, опублікувати чернетку.
   - Увійти як `LibraryAdmin`/`admin123` -> `admin.html`: додати, відредагувати та видалити тестового користувача.
