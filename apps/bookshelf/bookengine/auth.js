const crypto = require('crypto');
const { sendJson, readJsonBody } = require('./storage');

const SESSION_COOKIE = 'bookshelf_session';
const sessions = new Map();

function parseCookies(req) {
    const header = req.headers.cookie;
    if (!header) return {};
    const cookies = {};
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (key) {
            try {
                cookies[key] = decodeURIComponent(value);
            } catch {
                cookies[key] = value;
            }
        }
    }
    return cookies;
}

function getCurrentUser(req, users) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    const user = users.find(u => u.username === session.username);
    if (!user) {
        sessions.delete(token);
        return null;
    }
    return user;
}

function isAdmin(user) {
    return Boolean(user && user.role === 'admin');
}

function isStaff(user) {
    return Boolean(user && (user.role === 'admin' || user.role === 'librarian'));
}

function canEditDrafts(user) {
    return Boolean(user && user.username !== 'guest');
}

function toPublicUser(user) {
    if (!user) {
        return { username: null, visiblename: 'Гість', role: 'guest' };
    }
    return {
        username: user.username,
        visiblename: user.visiblename || user.username,
        role: user.role
    };
}

function deleteSessionsForUser(username) {
    for (const [token, session] of sessions.entries()) {
        if (session.username === username) {
            sessions.delete(token);
        }
    }
}

async function handleLogin(req, res, users) {
    try {
        const body = await readJsonBody(req);
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!username || !password) {
            return sendJson(res, 400, { error: 'Введіть логін та пароль' });
        }

        const user = users.find(u => u.username === username && u.password === password);
        if (!user) {
            return sendJson(res, 401, { error: 'Невірний логін або пароль' });
        }

        const token = crypto.randomBytes(24).toString('hex');
        sessions.set(token, { username: user.username });
        res.setHeader(
            'Set-Cookie',
            `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/`
        );
        return sendJson(res, 200, toPublicUser(user));
    } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message || 'Помилка входу' });
    }
}

function handleLogout(req, res) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (token) {
        sessions.delete(token);
    }
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return sendJson(res, 200, { ok: true });
}

function handleMe(req, res, users) {
    const user = getCurrentUser(req, users);
    return sendJson(res, 200, toPublicUser(user));
}

async function handleChangePassword(req, res, users, saveUsers) {
    const user = getCurrentUser(req, users);
    if (!user || user.username === 'guest') {
        return sendJson(res, 403, { error: 'Зміна пароля доступна лише авторизованим користувачам' });
    }

    try {
        const body = await readJsonBody(req);
        const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

        if (!oldPassword || !newPassword) {
            return sendJson(res, 400, { error: 'Заповніть поточний і новий пароль' });
        }
        if (user.password !== oldPassword) {
            return sendJson(res, 400, { error: 'Поточний пароль невірний' });
        }
        if (newPassword.length < 3) {
            return sendJson(res, 400, { error: 'Новий пароль має містити щонайменше 3 символи' });
        }

        user.password = newPassword;
        saveUsers();
        return sendJson(res, 200, { ok: true });
    } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message || 'Помилка зміни пароля' });
    }
}

module.exports = {
    getCurrentUser,
    isAdmin,
    isStaff,
    canEditDrafts,
    toPublicUser,
    deleteSessionsForUser,
    handleLogin,
    handleLogout,
    handleMe,
    handleChangePassword
};
