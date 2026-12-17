const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'bookdata');
const BOOKFILES_DIR = path.join(DATA_DIR, 'bookfiles');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BOOKFILES_DIR, { recursive: true });

function fetchFromFile(filename) {
    const filePath = path.join(DATA_DIR, filename);
    let data;

    try {
        data = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') {
            fs.writeFileSync(filePath, '[]\n', 'utf8');
            return [];
        }
        console.error(`Помилка при читанні файлу ${filename}:`, error);
        throw error;
    }

    if (!data.trim()) {
        fs.writeFileSync(filePath, '[]\n', 'utf8');
        return [];
    }

    const records = JSON.parse(data);
    if (!Array.isArray(records)) {
        throw new Error(`Файл ${filename} має містити JSON-масив.`);
    }
    return records;
}

function saveToFile(filename, data) {
    try {
        const filePath = path.join(DATA_DIR, filename);
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    } catch (error) {
        console.error(`Помилка при записі у файл ${filename}:`, error);
        throw error;
    }
}

function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload));
}

function sendHtml(res, statusCode, html) {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let totalBytes = 0;

        req.on('data', chunk => {
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
                reject({ statusCode: 413, message: 'Тіло запиту занадто велике' });
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });

        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (!raw.trim()) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject({ statusCode: 400, message: 'Неправильний формат JSON' });
            }
        });

        req.on('error', () => {
            reject({ statusCode: 400, message: 'Помилка читання запиту' });
        });
    });
}

module.exports = {
    ROOT_DIR,
    DATA_DIR,
    BOOKFILES_DIR,
    PUBLIC_DIR,
    fetchFromFile,
    saveToFile,
    sendJson,
    sendHtml,
    readJsonBody
};
