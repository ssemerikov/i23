document.addEventListener('DOMContentLoaded', async () => {
    const currentUser = await initNav('login');

    if (currentUser.username) {
        showProfile(currentUser);
    } else {
        bindLoginForm();
    }
});

function redirectByRole(role) {
    if (role === 'admin') {
        window.location.href = 'admin.html';
    } else if (role === 'librarian') {
        window.location.href = 'librarian.html';
    } else {
        window.location.href = 'index.html';
    }
}

function bindLoginForm() {
    const form = document.getElementById('login-form');
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;

        try {
            const { data: user } = await apiFetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            redirectByRole(user.role);
        } catch (error) {
            showStatus(error.message, 'error');
        }
    });
}

function showProfile(user) {
    document.getElementById('login-panel').classList.add('hidden');
    document.getElementById('profile-panel').classList.remove('hidden');

    document.getElementById('profile-summary').innerHTML =
        `Ви увійшли як <strong>${escapeHtml(user.visiblename)}</strong> (логін: <code>${escapeHtml(user.username)}</code>, роль: <strong>${escapeHtml(roleLabel(user.role))}</strong>).`;

    const linksDiv = document.getElementById('profile-links');
    linksDiv.innerHTML = '<a class="btn-link" href="index.html">Перейти до каталогу</a>';
    if (user.role === 'librarian' || user.role === 'admin') {
        linksDiv.innerHTML += '<a class="btn-link" href="librarian.html">Кабінет бібліотекаря</a>';
    }
    if (user.role === 'admin') {
        linksDiv.innerHTML += '<a class="btn-link" href="admin.html">Керування користувачами</a>';
    }

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'btn-secondary';
    logoutBtn.textContent = 'Вийти';
    logoutBtn.addEventListener('click', async () => {
        await apiFetch('/api/logout', { method: 'POST' });
        window.location.reload();
    });
    linksDiv.appendChild(logoutBtn);

    if (user.username !== 'guest') {
        const passwordForm = document.getElementById('password-form');
        passwordForm.classList.remove('hidden');
        passwordForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                await apiFetch('/api/change-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        oldPassword: document.getElementById('old-password').value,
                        newPassword: document.getElementById('new-password').value
                    })
                });
                passwordForm.reset();
                showStatus('Пароль успішно змінено.', 'success');
            } catch (error) {
                showStatus(error.message, 'error');
            }
        });
    }
}
