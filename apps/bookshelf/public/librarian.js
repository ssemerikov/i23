let libPage = 1;

document.addEventListener('DOMContentLoaded', async () => {
    const currentUser = await initNav('librarian');
    if (currentUser.role !== 'librarian' && currentUser.role !== 'admin') {
        document.getElementById('access-denied').classList.remove('hidden');
        return;
    }

    document.getElementById('librarian-content').classList.remove('hidden');
    bindLibrarianEvents();
    await Promise.all([loadLibraryFiles(), loadLibrarianBooks(1)]);
});

function bindLibrarianEvents() {
    document.getElementById('book-form').addEventListener('submit', saveBook);
    document.getElementById('book-cancel-btn').addEventListener('click', resetBookForm);

    document.getElementById('lib-scope').addEventListener('change', () => loadLibrarianBooks(1));
    document.getElementById('lib-search-q').addEventListener('input', () => loadLibrarianBooks(1));

    document.getElementById('standalone-upload-btn').addEventListener('click', async () => {
        const input = document.getElementById('standalone-file-input');
        if (!input.files || !input.files[0]) {
            showStatus('Оберіть файл для завантаження.', 'error');
            return;
        }
        try {
            const uploaded = await uploadFileToLibrary(input.files[0]);
            input.value = '';
            showStatus(`Файл ${uploaded.filename} завантажено.`, 'success');
            await loadLibraryFiles();
        } catch (error) {
            showStatus(error.message, 'error');
        }
    });
}

async function loadLibraryFiles(selected = '') {
    const select = document.getElementById('book-filename');
    const filesList = document.getElementById('files-list');

    try {
        const { data: files } = await apiFetch('/api/bookfiles');
        const currentValue = selected || select.value;

        select.innerHTML = '<option value="">Без файлу</option>';
        filesList.replaceChildren();

        if (files.length === 0) {
            filesList.innerHTML = '<p class="muted">Файлів ще немає.</p>';
        }

        for (const file of files) {
            const opt = document.createElement('option');
            opt.value = file.filename;
            opt.textContent = `${file.filename} (${formatBytes(file.size)})`;
            select.appendChild(opt);

            const row = document.createElement('div');
            row.className = 'file-row';
            row.innerHTML = `
                <div>
                    <strong>${escapeHtml(file.filename)}</strong>
                    <span class="muted"> (${formatBytes(file.size)})</span>
                </div>
                <div class="form-actions" style="margin-top: 0;">
                    <a class="btn-link btn-secondary btn-sm" href="/bookfiles/${encodeURIComponent(file.filename)}" target="_blank" rel="noopener">Відкрити</a>
                </div>
            `;
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-danger btn-sm';
            delBtn.textContent = 'Видалити';
            delBtn.addEventListener('click', () => deleteLibraryFile(file.filename));
            row.querySelector('.form-actions').appendChild(delBtn);
            filesList.appendChild(row);
        }

        if (currentValue) select.value = currentValue;
    } catch (error) {
        showStatus(`Помилка завантаження файлів: ${error.message}`, 'error');
    }
}

async function deleteLibraryFile(filename) {
    if (!confirm(`Видалити файл «${filename}» з електронної бібліотеки?`)) return;
    try {
        await apiFetch(`/api/bookfiles/${encodeURIComponent(filename)}`, { method: 'DELETE' });
        showStatus(`Файл ${filename} видалено.`, 'success');
        await Promise.all([loadLibraryFiles(), loadLibrarianBooks(libPage)]);
    } catch (error) {
        showStatus(error.message, 'error');
    }
}

async function loadLibrarianBooks(page = libPage) {
    const scope = document.getElementById('lib-scope').value;
    const q = document.getElementById('lib-search-q').value.trim();

    const params = new URLSearchParams({ page: String(page), limit: '5', scope });
    if (q) params.set('q', q);

    try {
        const { data: books, headers } = await apiFetch(`/api/books?${params.toString()}`);
        libPage = Number(headers.get('X-Current-Page')) || 1;
        const totalPages = Number(headers.get('X-Total-Pages')) || 1;

        const list = document.getElementById('lib-books-list');
        list.replaceChildren();
        if (books.length === 0) {
            list.innerHTML = '<p class="muted">Книг за обраним фільтром немає.</p>';
        } else {
            for (const book of books) {
                const isDraft = book.published === false;
                const actions = [
                    { label: 'Редагувати', className: 'btn-secondary btn-sm', onClick: fillBookForm },
                    {
                        label: isDraft ? 'Опублікувати' : 'У чернетки',
                        className: isDraft ? 'btn-success btn-sm' : 'btn-secondary btn-sm',
                        onClick: togglePublishBook
                    },
                    { label: 'Видалити', className: 'btn-danger btn-sm', onClick: deleteBook }
                ];
                list.appendChild(renderBookCard(book, actions));
            }
        }
        renderPagination(document.getElementById('lib-pagination'), libPage, totalPages, loadLibrarianBooks);
    } catch (error) {
        showStatus(`Помилка завантаження книг: ${error.message}`, 'error');
    }
}

function fillBookForm(book) {
    document.getElementById('book-id').value = book.id;
    document.getElementById('book-title').value = book.title || '';
    document.getElementById('book-author').value = book.author || '';
    document.getElementById('book-year').value = book.year || '';
    document.getElementById('book-genre').value = book.genre || '';
    document.getElementById('book-publisher').value = book.publisher || '';
    document.getElementById('book-pages').value = book.pages || '';
    document.getElementById('book-language').value = book.language || '';
    document.getElementById('book-isbn').value = book.isbn || '';
    document.getElementById('book-cover').value = book.coverImage || '';
    document.getElementById('book-description').value = book.description || '';
    document.getElementById('book-filename').value = book.filename || book.file || '';
    document.getElementById('book-published').checked = book.published !== false;

    document.getElementById('book-form-heading').textContent = `Редагувати книгу #${book.id}`;
    document.getElementById('book-submit-btn').textContent = 'Зберегти зміни';
    document.getElementById('book-cancel-btn').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetBookForm() {
    document.getElementById('book-form').reset();
    document.getElementById('book-id').value = '';
    document.getElementById('book-published').checked = true;
    document.getElementById('book-form-heading').textContent = 'Додати нову книгу';
    document.getElementById('book-submit-btn').textContent = 'Зберегти книгу';
    document.getElementById('book-cancel-btn').classList.add('hidden');
}

async function saveBook(e) {
    e.preventDefault();
    const id = document.getElementById('book-id').value;
    const uploadInput = document.getElementById('book-file-upload');
    let filename = document.getElementById('book-filename').value;

    try {
        if (uploadInput.files && uploadInput.files[0]) {
            const uploaded = await uploadFileToLibrary(uploadInput.files[0]);
            filename = uploaded.filename;
            await loadLibraryFiles(filename);
        }

        const payload = {
            title: document.getElementById('book-title').value.trim(),
            author: document.getElementById('book-author').value.trim(),
            year: document.getElementById('book-year').value,
            genre: document.getElementById('book-genre').value.trim(),
            publisher: document.getElementById('book-publisher').value.trim(),
            pages: document.getElementById('book-pages').value,
            language: document.getElementById('book-language').value.trim(),
            isbn: document.getElementById('book-isbn').value.trim(),
            coverImage: document.getElementById('book-cover').value.trim(),
            description: document.getElementById('book-description').value.trim(),
            filename,
            published: document.getElementById('book-published').checked
        };

        if (id) {
            await apiFetch(`/api/books/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            showStatus('Книгу успішно оновлено.', 'success');
        } else {
            await apiFetch('/api/books', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            showStatus('Книгу успішно додано.', 'success');
        }

        resetBookForm();
        await loadLibrarianBooks(libPage);
    } catch (error) {
        showStatus(error.message, 'error');
    }
}

async function togglePublishBook(book) {
    const nextPublished = book.published === false;
    try {
        await apiFetch(`/api/books/${book.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ published: nextPublished })
        });
        showStatus(nextPublished ? 'Книгу опубліковано.' : 'Книгу перенесено в чернетки.', 'success');
        await loadLibrarianBooks(libPage);
    } catch (error) {
        showStatus(error.message, 'error');
    }
}

async function deleteBook(book) {
    if (!confirm(`Видалити книгу «${book.title}»?`)) return;
    try {
        await apiFetch(`/api/books/${book.id}`, { method: 'DELETE' });
        showStatus('Книгу видалено.', 'success');
        if (document.getElementById('book-id').value === String(book.id)) {
            resetBookForm();
        }
        await loadLibrarianBooks(libPage);
    } catch (error) {
        showStatus(error.message, 'error');
    }
}
