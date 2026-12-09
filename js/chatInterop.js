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
