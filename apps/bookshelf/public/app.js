let currentUser = null;
let currentPage = 1;

document.addEventListener('DOMContentLoaded', async () => {
    currentUser = await initNav('index');
    bindCatalogEvents();
    await loadGenres();
    await loadCatalog(1);

    if (currentUser.username && currentUser.username !== 'guest') {
        document.getElementById('drafts-section').classList.remove('hidden');
        bindDraftEvents();
        await Promise.all([loadDraftFileOptions(), loadDrafts()]);
    }
});

function bindCatalogEvents() {
    const form = document.getElementById('search-form');
    const resetBtn = document.getElementById('reset-filters-btn');

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        loadCatalog(1);
    });

    document.getElementById('filter-genre').addEventListener('change', () => loadCatalog(1));
    document.getElementById('filter-has-file').addEventListener('change', () => loadCatalog(1));

    resetBtn.addEventListener('click', () => {
        form.reset();
        loadCatalog(1);
    });
}

async function loadGenres() {
    const select = document.getElementById('filter-genre');
    try {
        const { data: genres } = await apiFetch('/api/genres');
        const current = select.value;
        select.innerHTML = '<option value="">Усі жанри</option>';
        for (const genre of genres) {
            const opt = document.createElement('option');
            opt.value = genre;
            opt.textContent = genre;
            select.appendChild(opt);
        }
        if (current) select.value = current;
    } catch {
        // Не критично для базового перегляду
    }
}

async function loadCatalog(page = currentPage) {
    const q = document.getElementById('search-q').value.trim();
    const genre = document.getElementById('filter-genre').value;
    const language = document.getElementById('filter-language').value.trim();
    const hasFile = document.getElementById('filter-has-file').checked;

    const params = new URLSearchParams({ page: String(page), limit: '5', scope: 'published' });
    if (q) params.set('q', q);
    if (genre) params.set('genre', genre);
    if (language) params.set('language', language);
    if (hasFile) params.set('hasFile', 'true');

    try {
        const { data: books, headers } = await apiFetch(`/api/books?${params.toString()}`);
        currentPage = Number(headers.get('X-Current-Page')) || 1;
        const totalPages = Number(headers.get('X-Total-Pages')) || 1;
        const totalBooks = Number(headers.get('X-Total-Books')) || 0;

        document.getElementById('books-count').textContent = `Знайдено книг: ${totalBooks}`;
        renderCatalogBooks(books);
        renderPagination(document.getElementById('pagination'), currentPage, totalPages, loadCatalog);
    } catch (error) {
        showStatus(`Помилка завантаження каталогу: ${error.message}`, 'error');
    }
}

function renderCatalogBooks(books) {
    const list = document.getElementById('books-list');
    list.replaceChildren();
    if (books.length === 0) {
        list.innerHTML = '<p class="muted">За вашим запитом книг не знайдено.</p>';
        return;
    }
    for (const book of books) {
        list.appendChild(renderBookCard(book));
    }
}

function bindDraftEvents() {
    const draftForm = document.getElementById('draft-form');
    const cancelBtn = document.getElementById('draft-cancel-btn');

    draftForm.addEventListener('submit', saveDraft);
    cancelBtn.addEventListener('click', resetDraftForm);
}

async function loadDraftFileOptions(selectedFile = '') {
    const select = document.getElementById('draft-filename');
    try {
        const { data: files } = await apiFetch('/api/bookfiles');
        select.innerHTML = '<option value="">Без файлу</option>';
        for (const item of files) {
            const opt = document.createElement('option');
            opt.value = item.filename;
            opt.textContent = `${item.filename} (${formatBytes(item.size)})`;
            select.appendChild(opt);
        }
        if (selectedFile) select.value = selectedFile;
    } catch {
        // Ігноруємо, якщо список недоступний
    }
}

async function loadDrafts() {
    try {
        const { data: drafts } = await apiFetch('/api/books?scope=drafts&limit=50');
        const ownDrafts = currentUser.role === 'user'
            ? drafts.filter(d => d.createdBy === currentUser.username)
            : drafts;

        const list = document.getElementById('drafts-list');
        list.replaceChildren();

        if (ownDrafts.length === 0) {
            list.innerHTML = '<p class="muted">Немає збережених чернеток.</p>';
            return;
        }

        for (const draft of ownDrafts) {
            const actions = [
                {
                    label: 'Редагувати',
                    className: 'btn-secondary btn-sm',
                    onClick: fillDraftForm
                },
                {
                    label: 'Видалити',
                    className: 'btn-danger btn-sm',
                    onClick: deleteDraft
                }
            ];
            list.appendChild(renderBookCard(draft, actions));
        }
    } catch (error) {
        showStatus(`Помилка завантаження чернеток: ${error.message}`, 'error');
    }
}

function fillDraftForm(book) {
    document.getElementById('draft-id').value = book.id;
    document.getElementById('draft-title').value = book.title || '';
    document.getElementById('draft-author').value = book.author || '';
    document.getElementById('draft-genre').value = book.genre || '';
    document.getElementById('draft-language').value = book.language || '';
    document.getElementById('draft-description').value = book.description || '';
    document.getElementById('draft-filename').value = book.filename || book.file || '';
    document.getElementById('draft-form-heading').textContent = `Редагування чернетки: ${book.title}`;
    document.getElementById('draft-submit-btn').textContent = 'Оновити чернетку';
    document.getElementById('draft-cancel-btn').classList.remove('hidden');
    document.getElementById('drafts-section').scrollIntoView({ behavior: 'smooth' });
}

function resetDraftForm() {
    document.getElementById('draft-form').reset();
    document.getElementById('draft-id').value = '';
    document.getElementById('draft-form-heading').textContent = 'Мої незавершені твори (чернетки)';
    document.getElementById('draft-submit-btn').textContent = 'Зберегти чернетку';
    document.getElementById('draft-cancel-btn').classList.add('hidden');
}

async function saveDraft(e) {
    e.preventDefault();
    const id = document.getElementById('draft-id').value;
    const uploadInput = document.getElementById('draft-upload');
    let filename = document.getElementById('draft-filename').value;

    try {
        if (uploadInput.files && uploadInput.files[0]) {
            const uploaded = await uploadFileToLibrary(uploadInput.files[0]);
            filename = uploaded.filename;
            await loadDraftFileOptions(filename);
        }

        const payload = {
            title: document.getElementById('draft-title').value.trim(),
            author: document.getElementById('draft-author').value.trim(),
            genre: document.getElementById('draft-genre').value.trim(),
            language: document.getElementById('draft-language').value.trim(),
            description: document.getElementById('draft-description').value.trim(),
            filename,
            published: false
        };

        if (id) {
            await apiFetch(`/api/books/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            showStatus('Чернетку оновлено.', 'success');
        } else {
            await apiFetch('/api/books', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            showStatus('Чернетку збережено.', 'success');
        }

        resetDraftForm();
        await loadDrafts();
    } catch (error) {
        showStatus(error.message, 'error');
    }
}

async function deleteDraft(book) {
    if (!confirm(`Видалити чернетку «${book.title}»?`)) return;
    try {
        await apiFetch(`/api/books/${book.id}`, { method: 'DELETE' });
        showStatus('Чернетку видалено.', 'success');
        if (document.getElementById('draft-id').value === String(book.id)) {
            resetDraftForm();
        }
        await loadDrafts();
    } catch (error) {
        showStatus(error.message, 'error');
    }
}
