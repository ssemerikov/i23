let adminCurrentUser = null;

document.addEventListener('DOMContentLoaded', async () => {
    adminCurrentUser = await initNav('admin');
    if (adminCurrentUser.role !== 'admin') {
        document.getElementById('access-denied').classList.remove('hidden');
        return;
    }

    document.getElementById('admin-content').classList.remove('hidden');
    document.getElementById('user-form').addEventListener('submit', saveUser);
    document.getElementById('user-cancel-btn').addEventListener('click', resetUserForm);
    await loadUsers();
});

async function loadUsers() {
    try {
        const { data: users } = await apiFetch('/api/users');
        const list = document.getElementById('users-list');
        list.replaceChildren();

        for (const user of users) {
            const card = document.createElement('div');
            card.className = 'user-card';

            const info = document.createElement('div');
            info.innerHTML = `
                <div><strong>${escapeHtml(user.visiblename)}</strong> <span class="badge badge-role">${escapeHtml(roleLabel(user.role))}</span></div>
                <div class="muted">Логін: <code>${escapeHtml(user.username)}</code></div>
            `;

            const actions = document.createElement('div');
            actions.className = 'form-actions';
            actions.style.marginTop = '0';

            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'btn-secondary btn-sm';
            editBtn.textContent = 'Редагувати';
            editBtn.addEventListener('click', () => fillUserForm(user));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-danger btn-sm';
            delBtn.textContent = 'Видалити';
            delBtn.disabled = user.username === adminCurrentUser.username;
            delBtn.addEventListener('click', () => deleteUser(user));

            actions.append(editBtn, delBtn);
            card.append(info, actions);
            list.appendChild(card);
        }
    } catch (error) {
        showStatus(`Помилка завантаження користувачів: ${error.message}`, 'error');
    }
}

function fillUserForm(user) {
    document.getElementById('edit-username').value = user.username;
    const usernameInput = document.getElementById('user-username');
    usernameInput.value = user.username;
    usernameInput.disabled = true;

    document.getElementById('user-visiblename').value = user.visiblename;
    document.getElementById('user-role').value = user.role;

    const passInput = document.getElementById('user-password');
    passInput.value = '';
    passInput.required = false;
    passInput.placeholder = 'Залиште порожнім, щоб не змінювати';
    document.getElementById('user-password-label').textContent = 'Новий пароль (необов\'язково)';

    document.getElementById('user-form-heading').textContent = `Редагувати користувача: ${user.username}`;
    document.getElementById('user-submit-btn').textContent = 'Зберегти зміни';
    document.getElementById('user-cancel-btn').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetUserForm() {
    document.getElementById('user-form').reset();
    document.getElementById('edit-username').value = '';
    const usernameInput = document.getElementById('user-username');
    usernameInput.disabled = false;

    const passInput = document.getElementById('user-password');
    passInput.required = true;
    passInput.placeholder = 'Пароль';
    document.getElementById('user-password-label').textContent = 'Пароль *';

    document.getElementById('user-form-heading').textContent = 'Додати користувача';
    document.getElementById('user-submit-btn').textContent = 'Додати користувача';
    document.getElementById('user-cancel-btn').classList.add('hidden');
}

async function saveUser(e) {
    e.preventDefault();
    const editingUsername = document.getElementById('edit-username').value;
    const visiblename = document.getElementById('user-visiblename').value.trim();
    const role = document.getElementById('user-role').value;
    const password = document.getElementById('user-password').value;

    try {
        if (editingUsername) {
            const payload = { visiblename, role };
            if (password) payload.password = password;
            await apiFetch(`/api/users/${encodeURIComponent(editingUsername)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            showStatus(`Користувача ${editingUsername} оновлено.`, 'success');
        } else {
            const username = document.getElementById('user-username').value.trim();
            await apiFetch('/api/users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, visiblename, role, password })
            });
            showStatus(`Користувача ${username} створено.`, 'success');
        }
        resetUserForm();
        await loadUsers();
    } catch (error) {
        showStatus(error.message, 'error');
    }
}

async function deleteUser(user) {
    if (!confirm(`Видалити користувача «${user.username}»?`)) return;
    try {
        await apiFetch(`/api/users/${encodeURIComponent(user.username)}`, { method: 'DELETE' });
        showStatus(`Користувача ${user.username} видалено.`, 'success');
        if (document.getElementById('edit-username').value === user.username) {
            resetUserForm();
        }
        await loadUsers();
    } catch (error) {
        showStatus(error.message, 'error');
    }
}
