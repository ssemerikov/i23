const fs = require('fs');
const path = require('path');
const { BOOKFILES_DIR, sendJson } = require('./storage');
const { getCurrentUser, isStaff, canEditDrafts } = require('./auth');

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.epub', '.txt', '.fb2', '.djvu', '.doc', '.docx']);
const FILE_MIME_TYPES = {
    '.pdf': 'application/pdf',
    '.epub': 'application/epub+zip',
    '.txt': 'text/plain; charset=utf-8',
    '.fb2': 'application/xml; charset=utf-8',
    '.djvu': 'image/vnd.djvu',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

function sanitizeFilename(rawName) {
    if (typeof rawName !== 'string') return '';
    let decoded = rawName;
    try {
        decoded = decodeURIComponent(rawName);
    } catch {
        decoded = rawName;
    }
    const base = path.basename(decoded).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!base || base.startsWith('.')) return '';
    const ext = path.extname(base).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) return '';
    return base;
}

function handleListBookFiles(req, res, users) {
    const user = getCurrentUser(req, users);
    if (!isStaff(user) && !canEditDrafts(user)) {
        return sendJson(res, 403, { error: 'Доступ до списку файлів лише для авторизованих користувачів' });
    }

    try {
        const entries = fs.readdirSync(BOOKFILES_DIR, { withFileTypes: true });
        const files = entries
            .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
            .map(entry => {
                const stat = fs.statSync(path.join(BOOKFILES_DIR, entry.name));
                return { filename: entry.name, size: stat.size };
            })
            .sort((a, b) => a.filename.localeCompare(b.filename));
        return sendJson(res, 200, files);
    } catch {
        return sendJson(res, 500, { error: 'Не вдалося прочитати каталог файлів' });
    }
}

function handleUploadBookFile(req, res, users) {
    const user = getCurrentUser(req, users);
    if (!user) return sendJson(res, 401, { error: 'Потрібна авторизація' });
    if (!isStaff(user) && !canEditDrafts(user)) {
        return sendJson(res, 403, { error: 'Недостатньо прав для завантаження файлів' });
    }

    const safeName = sanitizeFilename(req.headers['x-filename']);
    if (!safeName) {
        return sendJson(res, 400, {
            error: 'Некоректне ім\'я або формат файлу (дозволено: pdf, epub, txt, fb2, djvu, doc, docx)'
        });
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', chunk => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_FILE_BYTES) {
            aborted = true;
            sendJson(res, 413, { error: 'Розмір файлу перевищує 25 МБ' });
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });

    req.on('end', () => {
        if (aborted) return;
        if (totalBytes === 0) {
            return sendJson(res, 400, { error: 'Файл порожній' });
        }

        const targetPath = path.resolve(BOOKFILES_DIR, safeName);
        if (!targetPath.startsWith(BOOKFILES_DIR + path.sep)) {
            return sendJson(res, 403, { error: 'Неприпустимий шлях файлу' });
        }

        try {
            fs.writeFileSync(targetPath, Buffer.concat(chunks));
            return sendJson(res, 201, { filename: safeName, size: totalBytes });
        } catch {
            return sendJson(res, 500, { error: 'Не вдалося зберегти файл' });
        }
    });

    req.on('error', () => {
        if (!aborted) sendJson(res, 400, { error: 'Помилка завантаження файлу' });
    });
}

function handleDeleteBookFile(req, res, rawFilename, books, saveBooks, users) {
    const user = getCurrentUser(req, users);
    if (!isStaff(user)) {
        return sendJson(res, 403, { error: 'Видаляти файли можуть лише бібліотекар або адміністратор' });
    }

    const safeName = sanitizeFilename(rawFilename);
    if (!safeName) return sendJson(res, 400, { error: 'Некоректне ім\'я файлу' });

    const targetPath = path.resolve(BOOKFILES_DIR, safeName);
    if (!targetPath.startsWith(BOOKFILES_DIR + path.sep)) {
        return sendJson(res, 403, { error: 'Заборонено' });
    }
    if (!fs.existsSync(targetPath)) {
        return sendJson(res, 404, { error: 'Файл не знайдено' });
    }

    fs.unlinkSync(targetPath);
    let updated = false;
    for (const book of books) {
        if (book.filename === safeName || book.file === safeName) {
            delete book.filename;
            delete book.file;
            updated = true;
        }
    }
    if (updated) saveBooks();

    return sendJson(res, 200, { deleted: safeName });
}

function handleServeBookFile(req, res, rawFilename, books, users, parsedUrl) {
    const cleanName = path.basename(decodeURIComponent(rawFilename || ''));
    const targetPath = path.resolve(BOOKFILES_DIR, cleanName);
    if (!cleanName || !targetPath.startsWith(BOOKFILES_DIR + path.sep)) {
        res.statusCode = 403;
        return res.end('Forbidden');
    }

    const user = getCurrentUser(req, users);
    const hasAccess = isStaff(user) || books.some(book => {
        const linked = book.filename === cleanName || book.file === cleanName;
        if (!linked) return false;
        if (book.published !== false) return true;
        return Boolean(user && user.username !== 'guest' && book.createdBy === user.username);
    });

    if (!hasAccess) {
        res.statusCode = 403;
        return res.end('Forbidden');
    }

    fs.readFile(targetPath, (err, data) => {
        if (err) {
            res.statusCode = err.code === 'ENOENT' ? 404 : 500;
            return res.end(err.code === 'ENOENT' ? 'File not found' : 'Server error');
        }
        const ext = path.extname(cleanName).toLowerCase();
        const disposition = parsedUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline';
        res.statusCode = 200;
        res.setHeader('Content-Type', FILE_MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Content-Disposition', `${disposition}; filename="${cleanName}"`);
        res.end(data);
    });
}

module.exports = {
    handleListBookFiles,
    handleUploadBookFile,
    handleDeleteBookFile,
    handleServeBookFile
};
