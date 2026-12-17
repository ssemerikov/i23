const fs = require('fs');
const path = require('path');
const { PUBLIC_DIR, sendHtml } = require('./storage');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml'
};

function handleStaticFile(req, res, pathname) {
    const relativePath = pathname === '/'
        ? 'index.html'
        : pathname.replace(/^\/public\//, '').replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, relativePath);

    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
        return sendHtml(res, 403, '<h1>403 Forbidden</h1>');
    }

    const extname = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[extname] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
        if (err) {
            if (err.code === 'ENOENT') {
                return sendHtml(res, 404, '<h1>404 Not Found</h1>');
            }
            return sendHtml(res, 500, '<h1>500 Internal Server Error</h1>');
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType);
        res.end(data);
    });
}

module.exports = { handleStaticFile };
