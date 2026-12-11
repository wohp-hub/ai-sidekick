// Browser helpers for the chat page: composer keyboard handling, auto-resize,
// paste and drag & drop of files (forwarded to the Blazor InputFile element) and scrolling.

const MaxComposerHeight = 240;

function forwardFiles(fileInput, files) {
    if (!files || files.length === 0) {
        return false;
    }
    const transfer = new DataTransfer();
    for (const file of files) {
        transfer.items.add(file);
    }
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}

function autoResize(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, MaxComposerHeight) + 'px';
}

export function initComposer(textarea, fileInput, dropZone, dotnetRef) {
    const onKeyDown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            dotnetRef.invokeMethodAsync('OnEnterPressedAsync', textarea.value);
        }
    };
    const onInput = () => autoResize(textarea);
    const onPaste = event => {
        const files = event.clipboardData?.files;
        if (files && files.length > 0 && forwardFiles(fileInput, files)) {
            event.preventDefault();
        }
    };
    const onDragOver = event => {
        if (event.dataTransfer?.types?.includes('Files')) {
            event.preventDefault();
            dropZone.classList.add('drag-over');
        }
    };
    const onDragLeave = event => {
        if (!dropZone.contains(event.relatedTarget)) {
            dropZone.classList.remove('drag-over');
        }
    };
    const onDrop = event => {
        dropZone.classList.remove('drag-over');
        if (event.dataTransfer?.files?.length > 0) {
            event.preventDefault();
            forwardFiles(fileInput, event.dataTransfer.files);
        }
    };

    textarea.addEventListener('keydown', onKeyDown);
    textarea.addEventListener('input', onInput);
    textarea.addEventListener('paste', onPaste);
    dropZone.addEventListener('dragover', onDragOver);
    dropZone.addEventListener('dragleave', onDragLeave);
    dropZone.addEventListener('drop', onDrop);
    autoResize(textarea);

    return {
        dispose: () => {
            textarea.removeEventListener('keydown', onKeyDown);
            textarea.removeEventListener('input', onInput);
            textarea.removeEventListener('paste', onPaste);
            dropZone.removeEventListener('dragover', onDragOver);
            dropZone.removeEventListener('dragleave', onDragLeave);
            dropZone.removeEventListener('drop', onDrop);
        }
    };
}

export function resetComposer(textarea) {
    textarea.value = '';
    autoResize(textarea);
    textarea.focus();
}

export function focusElement(element) {
    element?.focus();
}

export function openFilePicker(fileInput) {
    fileInput.click();
}

export function isNearBottom(element) {
    return element.scrollHeight - element.scrollTop - element.clientHeight < 80;
}

export function scrollToBottom(element) {
    element.scrollTop = element.scrollHeight;
}

export async function copyText(text) {
    await navigator.clipboard.writeText(text);
}

// Downloads and code block toolbar (buttons rendered by MarkdownRenderer).

const MimeTypes = {
    csv: 'text/csv', tsv: 'text/tab-separated-values', md: 'text/markdown', json: 'application/json',
    xml: 'application/xml', html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml'
};

function timestamp() {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function downloadText(baseName, extension, text, withTimestamp = true) {
    const ext = /^[a-z0-9]{1,10}$/i.test(extension ?? '') ? extension.toLowerCase() : 'txt';
    // Excel only detects UTF-8 in CSV files with a byte order mark.
    const content = ext === 'csv' || ext === 'tsv' ? '\uFEFF' + text : text;
    const blob = new Blob([content], { type: `${MimeTypes[ext] ?? 'text/plain'};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = withTimestamp ? `${baseName}-${timestamp()}.${ext}` : `${baseName}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function flashLabel(button, label) {
    const original = button.dataset.label ?? button.textContent;
    button.dataset.label = original;
    button.textContent = label;
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(() => { button.textContent = original; }, 1500);
}

export function initCodeBlocks(container) {
    const onClick = async event => {
        const button = event.target.closest?.('[data-code-action]');
        if (!button || !container.contains(button)) {
            return;
        }
        const code = button.closest('.code-block')?.querySelector('pre code, pre')?.textContent ?? '';
        if (button.dataset.codeAction === 'copy') {
            try {
                await navigator.clipboard.writeText(code);
                flashLabel(button, 'Kopiert');
            } catch {
                flashLabel(button, 'Fehlgeschlagen');
            }
        } else if (button.dataset.codeAction === 'download') {
            downloadText('code', button.dataset.extension, code);
        }
    };

    container.addEventListener('click', onClick);
    return {
        dispose: () => container.removeEventListener('click', onClick)
    };
}
