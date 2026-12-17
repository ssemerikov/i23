const { sendJson, readJsonBody } = require('./storage');
const { getCurrentUser, isAdmin, toPublicUser, deleteSessionsForUser } = require('./auth');

const VALID_ROLES = new Set(['admin', 'librarian', 'user']);

function requireAdmin(req, res, users) {
    const currentUser = getCurrentUser(req, users);
    if (!currentUser) {
        sendJson(res, 401, { error: 'Потрібна авторизація' });
        return null;
    }
    if (!isAdmin(currentUser)) {
        sendJson(res, 403, { error: 'Доступ лише для адміністратора' });
        return null;
    }
    return currentUser;
}

function handleListUsers(req, res, users) {
    if (!requireAdmin(req, res, users)) return;
    return sendJson(res, 200, users.map(toPublicUser));
}

async function handleCreateUser(req, res, users, saveUsers) {
    if (!requireAdmin(req, res, users)) return;

    try {
        const body = await readJsonBody(req);
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const visiblename = typeof body.visiblename === 'string' ? body.visiblename.trim() : '';
        const role = typeof body.role === 'string' ? body.role.trim() : '';

        if (!username || !password || !visiblename || !VALID_ROLES.has(role)) {
            return sendJson(res, 400, {
                error: 'Вкажіть логін, пароль, видиме ім\'я та коректну роль (admin, librarian, user)'
            });
        }
        if (!/^[a-zA-Z0-9_.-]{2,40}$/.test(username)) {
            return sendJson(res, 400, {
                error: 'Логін має містити 2-40 символів (латиниця, цифри, _, ., -)'
            });
        }

        const exists = users.some(u => u.username.toLowerCase() === username.toLowerCase());
        if (exists) {
            return sendJson(res, 409, { error: 'Користувач із таким логіном вже існує' });
        }

        const created = { username, password, visiblename, role };
        users.push(created);
        saveUsers();
        return sendJson(res, 201, toPublicUser(created));
    } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message || 'Помилка створення користувача' });
    }
}

async function handleUpdateUser(req, res, targetUsername, users, saveUsers) {
    const adminUser = requireAdmin(req, res, users);
    if (!adminUser) return;

    const user = users.find(u => u.username === targetUsername);
    if (!user) {
        return sendJson(res, 404, { error: 'Користувача не знайдено' });
    }

    try {
        const body = await readJsonBody(req);
        const visiblename = typeof body.visiblename === 'string' ? body.visiblename.trim() : user.visiblename;
        const role = typeof body.role === 'string' ? body.role.trim() : user.role;
        const password = typeof body.password === 'string' ? body.password : '';

        if (!visiblename || !VALID_ROLES.has(role)) {
            return sendJson(res, 400, { error: 'Некоректне ім\'я або роль користувача' });
        }

        const adminCount = users.filter(u => u.role === 'admin').length;
        if (user.role === 'admin' && role !== 'admin' && adminCount <= 1) {
            return sendJson(res, 400, { error: 'Неможливо зняти права з останнього адміністратора' });
        }

        user.visiblename = visiblename;
        user.role = role;
        if (password) {
            user.password = password;
        }
        saveUsers();
        return sendJson(res, 200, toPublicUser(user));
    } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message || 'Помилка оновлення користувача' });
    }
}

function handleDeleteUser(req, res, targetUsername, users, saveUsers) {
    const adminUser = requireAdmin(req, res, users);
    if (!adminUser) return;

    if (adminUser.username === targetUsername) {
        return sendJson(res, 400, { error: 'Неможливо видалити власний обліковий запис' });
    }

    const index = users.findIndex(u => u.username === targetUsername);
    if (index === -1) {
        return sendJson(res, 404, { error: 'Користувача не знайдено' });
    }

    const target = users[index];
    const adminCount = users.filter(u => u.role === 'admin').length;
    if (target.role === 'admin' && adminCount <= 1) {
        return sendJson(res, 400, { error: 'Неможливо видалити останнього адміністратора' });
    }

    users.splice(index, 1);
    deleteSessionsForUser(targetUsername);
    saveUsers();
    return sendJson(res, 200, toPublicUser(target));
}

module.exports = {
    handleListUsers,
    handleCreateUser,
    handleUpdateUser,
    handleDeleteUser
};
