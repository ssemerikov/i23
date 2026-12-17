const path = require('path');
const { sendJson, readJsonBody } = require('./storage');
const { getCurrentUser, isStaff, canEditDrafts } = require('./auth');

function isPublished(book) {
    return book.published !== false;
}

function getVisibleBooks(books, user) {
    if (isStaff(user)) {
        return books;
    }
    if (canEditDrafts(user)) {
        return books.filter(book => isPublished(book) || book.createdBy === user.username);
    }
    return books.filter(isPublished);
}

function parseOptionalInt(value) {
    if (value === undefined || value === null || value === '') return undefined;
    const num = Number(value);
    return Number.isInteger(num) && num > 0 ? num : null;
}

function cleanText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function buildBookFields(body, existingBook = {}) {
    const title = cleanText(body.title !== undefined ? body.title : existingBook.title);
    const author = cleanText(body.author !== undefined ? body.author : existingBook.author);
    if (!title || !author) {
        return { error: 'Назва книги та автор є обов\'язковими' };
    }

    const year = body.year !== undefined ? parseOptionalInt(body.year) : existingBook.year;
    if (year === null) {
        return { error: 'Рік видання має бути додатнім цілим числом' };
    }

    const pages = body.pages !== undefined ? parseOptionalInt(body.pages) : existingBook.pages;
    if (pages === null) {
        return { error: 'Кількість сторінок має бути додатнім цілим числом' };
    }

    const rawFilename = body.filename !== undefined ? body.filename : (body.file !== undefined ? body.file : existingBook.filename);
    const filename = rawFilename ? path.basename(cleanText(rawFilename)) : '';

    const next = {
        id: existingBook.id,
        title,
        author
    };

    const textFields = ['genre', 'description', 'publisher', 'language', 'isbn', 'coverImage'];
    for (const key of textFields) {
        const val = cleanText(body[key] !== undefined ? body[key] : existingBook[key]);
        if (val) next[key] = val;
    }
    if (year !== undefined) next.year = year;
    if (pages !== undefined) next.pages = pages;
    if (filename) next.filename = filename;

    return { book: next };
}

function matchesSearch(book, q) {
    if (!q) return true;
    const needle = q.toLocaleLowerCase();
    const haystack = [
        book.title,
        book.author,
        book.genre,
        book.description,
        book.publisher,
        book.language,
        book.isbn,
        book.year ? String(book.year) : ''
    ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase();
    return haystack.includes(needle);
}

function handleListBooks(req, res, parsedUrl, books, users) {
    const user = getCurrentUser(req, users);
    const requestedPage = parsedUrl.searchParams.has('page')
        ? Number(parsedUrl.searchParams.get('page'))
        : 1;
    const requestedLimit = parsedUrl.searchParams.has('limit')
        ? Number(parsedUrl.searchParams.get('limit'))
        : 5;

    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) {
        return sendJson(res, 400, { error: 'Page must be a positive integer' });
    }
    if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 50) {
        return sendJson(res, 400, { error: 'Limit must be between 1 and 50' });
    }

    const q = cleanText(parsedUrl.searchParams.get('q'));
    const genre = cleanText(parsedUrl.searchParams.get('genre'));
    const language = cleanText(parsedUrl.searchParams.get('language'));
    const hasFile = parsedUrl.searchParams.get('hasFile') === 'true';
    const scope = parsedUrl.searchParams.get('scope') || (isStaff(user) ? 'all' : 'published');

    let list = getVisibleBooks(books, user);

    if (scope === 'published') {
        list = list.filter(isPublished);
    } else if (scope === 'drafts') {
        list = list.filter(book => !isPublished(book));
    }

    if (q) list = list.filter(book => matchesSearch(book, q));
    if (genre) list = list.filter(book => (book.genre || '').toLocaleLowerCase() === genre.toLocaleLowerCase());
    if (language) list = list.filter(book => (book.language || '').toLocaleLowerCase() === language.toLocaleLowerCase());
    if (hasFile) list = list.filter(book => Boolean(book.filename || book.file));

    const totalPages = Math.max(1, Math.ceil(list.length / requestedLimit));
    const page = Math.min(requestedPage, totalPages);
    const start = (page - 1) * requestedLimit;
    const pageBooks = list.slice(start, start + requestedLimit);

    res.setHeader('X-Current-Page', String(page));
    res.setHeader('X-Total-Pages', String(totalPages));
    res.setHeader('X-Total-Books', String(list.length));
    return sendJson(res, 200, pageBooks);
}

function handleListGenres(req, res, books, users) {
    const user = getCurrentUser(req, users);
    const visible = getVisibleBooks(books, user);
    const genres = Array.from(
        new Set(visible.map(book => cleanText(book.genre)).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'uk'));
    return sendJson(res, 200, genres);
}

function hasDuplicateTitleAuthor(books, title, author, excludeId = null) {
    const norm = value => value.trim().toLocaleLowerCase();
    return books.some(book =>
        book.id !== excludeId &&
        norm(book.title) === norm(title) &&
        norm(book.author) === norm(author)
    );
}

async function handleCreateBook(req, res, books, saveBooks, users) {
    const user = getCurrentUser(req, users);
    if (!user) return sendJson(res, 401, { error: 'Потрібна авторизація' });
    if (!isStaff(user) && !canEditDrafts(user)) {
        return sendJson(res, 403, { error: 'Недостатньо прав для створення твору' });
    }

    try {
        const body = await readJsonBody(req);
        const { book, error } = buildBookFields(body);
        if (error) return sendJson(res, 400, { error });

        if (hasDuplicateTitleAuthor(books, book.title, book.author)) {
            return sendJson(res, 409, { error: 'Книга з такою назвою та автором вже існує' });
        }

        book.id = books.length > 0 ? Math.max(...books.map(b => b.id)) + 1 : 1;
        if (isStaff(user)) {
            book.published = body.published !== false;
            if (!book.published) book.createdBy = user.username;
        } else {
            book.published = false;
            book.createdBy = user.username;
        }

        books.push(book);
        saveBooks();
        return sendJson(res, 201, book);
    } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message || 'Неправильний формат JSON' });
    }
}

async function handleUpdateBook(req, res, id, books, saveBooks, users) {
    const user = getCurrentUser(req, users);
    if (!user) return sendJson(res, 401, { error: 'Потрібна авторизація' });

    const index = books.findIndex(b => b.id === id);
    if (index === -1) return sendJson(res, 404, { error: 'Книгу не знайдено' });

    const existing = books[index];
    const staff = isStaff(user);
    const ownsDraft = canEditDrafts(user) && !isPublished(existing) && existing.createdBy === user.username;

    if (!staff && !ownsDraft) {
        return sendJson(res, 403, { error: 'Недостатньо прав для редагування цієї книги' });
    }

    try {
        const body = await readJsonBody(req);
        if (!staff && body.published === true) {
            return sendJson(res, 403, { error: 'Публікувати твори можуть лише бібліотекар або адміністратор' });
        }

        const { book, error } = buildBookFields(body, existing);
        if (error) return sendJson(res, 400, { error });

        if (hasDuplicateTitleAuthor(books, book.title, book.author, id)) {
            return sendJson(res, 409, { error: 'Книга з такою назвою та автором вже існує' });
        }

        if (staff) {
            book.published = body.published !== undefined ? Boolean(body.published) : isPublished(existing);
            if (!book.published && existing.createdBy) {
                book.createdBy = existing.createdBy;
            } else if (!book.published && !existing.createdBy) {
                book.createdBy = user.username;
            }
        } else {
            book.published = false;
            book.createdBy = existing.createdBy;
        }

        books[index] = book;
        saveBooks();
        return sendJson(res, 200, book);
    } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message || 'Неправильний формат JSON' });
    }
}

function handleDeleteBook(req, res, id, books, saveBooks, users) {
    const user = getCurrentUser(req, users);
    if (!user) return sendJson(res, 401, { error: 'Потрібна авторизація' });

    const index = books.findIndex(b => b.id === id);
    if (index === -1) return sendJson(res, 404, { error: 'Книгу не знайдено' });

    const target = books[index];
    const staff = isStaff(user);
    const ownsDraft = canEditDrafts(user) && !isPublished(target) && target.createdBy === user.username;

    if (!staff && !ownsDraft) {
        return sendJson(res, 403, { error: 'Недостатньо прав для видалення цієї книги' });
    }

    const deleted = books.splice(index, 1)[0];
    saveBooks();
    return sendJson(res, 200, deleted);
}

module.exports = {
    handleListBooks,
    handleListGenres,
    handleCreateBook,
    handleUpdateBook,
    handleDeleteBook
};
