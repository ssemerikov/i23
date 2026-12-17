function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

let statusTimer = null;

function showStatus(message, type = 'info') {
    const statusDiv = document.getElementById('status');
    if (!statusDiv) return;
    statusDiv.textContent = message;
    statusDiv.className = `status ${type}`;
    if (statusTimer) clearTimeout(statusTimer);
    if (message) {
        statusTimer = setTimeout(() => {
            statusDiv.textContent = '';
            statusDiv.className = 'status';
        }, 5000);
    }
}

async function apiFetch(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        ...options
    });
    const text = await response.text();
    let data = null;
    if (text) {
        try {
            data = JSON.parse(text);
        } catch {
            data = text;
        }
    }
    if (!response.ok) {
        const message = (data && data.error) ? data.error : `HTTP ${response.status}`;
        const err = new Error(message);
        err.status = response.status;
        throw err;
    }
    return { data, headers: response.headers };
}

async function uploadFileToLibrary(file) {
    const response = await fetch('/api/bookfiles', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
            'X-Filename': encodeURIComponent(file.name),
            'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(data?.error || `Помилка завантаження (${response.status})`);
    }
    return data;
}

function roleLabel(role) {
    const labels = {
        admin: 'Адміністратор',
        librarian: 'Бібліотекар',
        user: 'Користувач',
        guest: 'Гість'
    };
    return labels[role] || role;
}

async function initNav(activePage) {
    const topbar = document.getElementById('topbar');
    let currentUser = { username: null, visiblename: 'Гість', role: 'guest' };

    try {
        const { data } = await apiFetch('/api/me');
        if (data) currentUser = data;
    } catch {
        // Залишаємо гостьовий стан за замовчуванням
    }

    if (!topbar) return currentUser;

    const links = [
        { href: 'index.html', key: 'index', label: 'Каталог' }
    ];
    if (currentUser.role === 'librarian' || currentUser.role === 'admin') {
        links.push({ href: 'librarian.html', key: 'librarian', label: 'Бібліотекар' });
    }
    if (currentUser.role === 'admin') {
        links.push({ href: 'admin.html', key: 'admin', label: 'Адмін' });
    }
    links.push({
        href: 'login.html',
        key: 'login',
        label: currentUser.username ? 'Профіль' : 'Увійти'
    });

    const navHtml = links
        .map(link => `<a class="nav-link ${link.key === activePage ? 'active' : ''}" href="${link.href}">${link.label}</a>`)
        .join('');

    const logoutBtnHtml = currentUser.username
        ? '<button type="button" id="nav-logout-btn" class="btn-secondary btn-sm">Вийти</button>'
        : '';

    topbar.innerHTML = `
        <div class="topbar-brand-row">
            <a class="brand-title" href="index.html">Бібліотека</a>
            <span class="user-pill">${escapeHtml(currentUser.visiblename)} (${escapeHtml(roleLabel(currentUser.role))})</span>
        </div>
        <nav class="topbar-nav" aria-label="Головна навігація">
            ${navHtml}
            ${logoutBtnHtml}
        </nav>
    `;

    const logoutBtn = document.getElementById('nav-logout-btn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            try {
                await apiFetch('/api/logout', { method: 'POST' });
                window.location.href = 'login.html';
            } catch (error) {
                showStatus(error.message, 'error');
            }
        });
    }

    return currentUser;
}

function renderBookCard(book, actions = []) {
    const card = document.createElement('article');
    const isDraft = book.published === false;
    const bookFile = book.filename || book.file || '';
    card.className = `book-card${isDraft ? ' is-draft' : ''}`;

    const metaParts = [escapeHtml(book.author)];
    if (book.year) metaParts.push(escapeHtml(book.year));
    if (book.genre) metaParts.push(escapeHtml(book.genre));

    const badges = [];
    if (isDraft) {
        const ownerSuffix = book.createdBy ? ` (${escapeHtml(book.createdBy)})` : '';
        badges.push(`<span class="badge badge-draft">Чернетка${ownerSuffix}</span>`);
    }
    if (bookFile) {
        badges.push(`<span class="badge badge-file">Файл: ${escapeHtml(bookFile)}</span>`);
    }

    const specs = [
        ['Рік видання', book.year],
        ['Жанр', book.genre],
        ['Видавництво', book.publisher],
        ['Сторінок', book.pages],
        ['Мова', book.language],
        ['ISBN', book.isbn]
    ].filter(([, val]) => val !== undefined && val !== null && val !== '');

    const specsHtml = specs.length
        ? `<dl class="book-specs">${specs.map(([label, val]) => `<div><dt>${label}:</dt><dd>${escapeHtml(val)}</dd></div>`).join('')}</dl>`
        : '<p class="muted">Додаткові реквізити не вказано.</p>';

    const coverHtml = book.coverImage
        ? `<img class="book-cover" src="${escapeHtml(book.coverImage)}" alt="Обкладинка: ${escapeHtml(book.title)}" onerror="this.style.display='none'">`
        : '';

    const descriptionHtml = book.description
        ? `<p>${escapeHtml(book.description)}</p>`
        : '';

    const fileLinksHtml = bookFile
        ? `<div class="file-actions">
                <a class="btn-link btn-sm" href="/bookfiles/${encodeURIComponent(bookFile)}" target="_blank" rel="noopener">Відкрити файл</a>
                <a class="btn-link btn-secondary btn-sm" href="/bookfiles/${encodeURIComponent(bookFile)}?download=1">Завантажити</a>
           </div>`
        : '';

    card.innerHTML = `
        <div class="book-summary-row">
            <div>
                <div class="book-title">${escapeHtml(book.title)}</div>
                <div class="book-meta-line">${metaParts.join(' · ')}</div>
            </div>
            ${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}
        </div>
        <details class="book-details">
            <summary>Детальніше</summary>
            <div class="book-extra">
                <div class="book-extra-body">
                    ${coverHtml}
                    <div>
                        ${descriptionHtml}
                        ${specsHtml}
                    </div>
                </div>
                ${fileLinksHtml}
            </div>
        </details>
    `;

    if (actions.length > 0) {
        const actionsRow = document.createElement('div');
        actionsRow.className = 'card-actions';
        for (const action of actions) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = action.className || 'btn-secondary btn-sm';
            btn.textContent = action.label;
            btn.addEventListener('click', () => action.onClick(book));
            actionsRow.appendChild(btn);
        }
        card.appendChild(actionsRow);
    }

    return card;
}

function renderPagination(containerEl, currentPage, totalPages, onPageChange) {
    if (!containerEl) return;
    containerEl.replaceChildren();

    if (totalPages <= 1) return;

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn-secondary btn-sm';
    prevBtn.textContent = 'Попередня';
    prevBtn.disabled = currentPage <= 1;
    prevBtn.addEventListener('click', () => onPageChange(currentPage - 1));

    const label = document.createElement('span');
    label.textContent = `Сторінка ${currentPage} з ${totalPages}`;
    label.setAttribute('aria-live', 'polite');

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn-secondary btn-sm';
    nextBtn.textContent = 'Наступна';
    nextBtn.disabled = currentPage >= totalPages;
    nextBtn.addEventListener('click', () => onPageChange(currentPage + 1));

    containerEl.append(prevBtn, label, nextBtn);
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}
