const http = require('http');
const { URL } = require('url');

const storage = require('./storage');
const auth = require('./auth');
const usersApi = require('./users');
const catalog = require('./catalog');
const bookfiles = require('./bookfiles');
const staticFiles = require('./static');

const port = Number(process.env.PORT) || 3000;

let books = storage.fetchFromFile('books.json');
let users = storage.fetchFromFile('users.json');

const saveBooks = () => storage.saveToFile('books.json', books);
const saveUsers = () => storage.saveToFile('users.json', users);

const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const method = req.method;

    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Filename');
    res.setHeader('Access-Control-Expose-Headers', 'X-Current-Page, X-Total-Pages, X-Total-Books');

    if (method === 'OPTIONS') {
        res.statusCode = 204;
        return res.end();
    }

    // Автентифікація та профіль
    if (pathname === '/api/login' && method === 'POST') return auth.handleLogin(req, res, users);
    if (pathname === '/api/logout' && method === 'POST') return auth.handleLogout(req, res);
    if (pathname === '/api/me' && method === 'GET') return auth.handleMe(req, res, users);
    if (pathname === '/api/change-password' && method === 'POST') return auth.handleChangePassword(req, res, users, saveUsers);

    // Управління користувачами (admin)
    if (pathname === '/api/users' && method === 'GET') return usersApi.handleListUsers(req, res, users);
    if (pathname === '/api/users' && method === 'POST') return usersApi.handleCreateUser(req, res, users, saveUsers);
    if (pathname.startsWith('/api/users/') && method === 'PUT') {
        return usersApi.handleUpdateUser(req, res, decodeURIComponent(pathname.slice('/api/users/'.length)), users, saveUsers);
    }
    if (pathname.startsWith('/api/users/') && method === 'DELETE') {
        return usersApi.handleDeleteUser(req, res, decodeURIComponent(pathname.slice('/api/users/'.length)), users, saveUsers);
    }

    // Каталог книг, пошук, чернетки
    if (pathname === '/api/genres' && method === 'GET') return catalog.handleListGenres(req, res, books, users);
    if (pathname === '/api/books' && method === 'GET') return catalog.handleListBooks(req, res, parsedUrl, books, users);
    if (pathname === '/api/books' && method === 'POST') return catalog.handleCreateBook(req, res, books, saveBooks, users);
    if (pathname.startsWith('/api/books/') && method === 'PUT') {
        return catalog.handleUpdateBook(req, res, Number(pathname.slice('/api/books/'.length)), books, saveBooks, users);
    }
    if (pathname.startsWith('/api/books/') && method === 'DELETE') {
        return catalog.handleDeleteBook(req, res, Number(pathname.slice('/api/books/'.length)), books, saveBooks, users);
    }

    // Електронна бібліотека (bookdata/bookfiles)
    if (pathname === '/api/bookfiles' && method === 'GET') return bookfiles.handleListBookFiles(req, res, users);
    if (pathname === '/api/bookfiles' && method === 'POST') return bookfiles.handleUploadBookFile(req, res, users);
    if (pathname.startsWith('/api/bookfiles/') && method === 'DELETE') {
        return bookfiles.handleDeleteBookFile(req, res, pathname.slice('/api/bookfiles/'.length), books, saveBooks, users);
    }
    if (pathname.startsWith('/bookfiles/') && method === 'GET') {
        return bookfiles.handleServeBookFile(req, res, pathname.slice('/bookfiles/'.length), books, users, parsedUrl);
    }

    // Службовий статус та статика
    if (pathname === '/api/status' && method === 'GET') {
        return storage.sendJson(res, 200, { status: 'OK', timestamp: new Date().toISOString() });
    }

    return staticFiles.handleStaticFile(req, res, pathname);
});

server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`Порт ${port} зайнятий. Запустіть сервер з іншим портом: PORT=3001 npm start`);
        return;
    }
    throw error;
});

server.listen(port, () => {
    console.log(`Server running at http://localhost:${port}/`);
});
