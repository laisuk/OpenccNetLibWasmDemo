import {createPdfiumLoader} from "./pdfium/pdfium_bridge.js";
import {loadClassicPdfium} from "./pdfium/load_classic_pdfium.js";

import {attachHeadingValidation, createRustLoader} from "./pdfiumHeadingValidation.js";

const loadRust = createRustLoader(() => import("./pdfium/pdfium_helper_wasm.js"));

const load = createPdfiumLoader({
    loadPdfium: () => loadClassicPdfium(
        new URL("./pdfium/pdfium.js", import.meta.url)),
    loadRust
});

async function loadWithCancellation(signal, start) {
    signal.throwIfAborted();
    let onAbort;
    try {
        const cancelled = new Promise((_, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener("abort", onAbort, {once: true});
        });
        // Keep shared initialization alive for the next selection.
        return await Promise.race([start(), cancelled]);
    } finally {
        signal.removeEventListener("abort", onAbort);
    }
}

async function readPdf(file, signal) {
    signal.throwIfAborted();
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.addEventListener("abort", abort, {once: true});
    try {
        const buffer = await new Promise((resolve, reject) => {
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.onabort = () => reject(signal.reason);
            reader.readAsArrayBuffer(file);
        });
        return new Uint8Array(buffer);
    } finally {
        signal.removeEventListener("abort", abort);
    }
}

function createProgressPanel(id) {
    const panel = document.getElementById(id);
    const progress = panel.querySelector("progress");
    const text = panel.querySelector('[role="status"]');
    const cancel = panel.querySelector("button");
    return {
        cancel,
        stage(message, cancellable = true) {
            progress.removeAttribute("value");
            text.textContent = message;
            cancel.hidden = !cancellable;
            cancel.disabled = !cancellable;
            panel.hidden = false;
        },
        page(page, total) {
            progress.max = total;
            progress.value = page;
            text.textContent = `Page ${page} of ${total} (${Math.floor(page * 100 / total)}%)`;
        },
        hide() {
            panel.hidden = true;
        }
    };
}

async function extractPdf(file, options, validation, progress, signal, maxFileBytes, showReflowStage) {
    if (file.size > maxFileBytes) {
        throw new Error(`File exceeds the ${maxFileBytes / (1024 * 1024)} MiB limit.`);
    }

    progress.stage("Initializing PDF extraction…");
    if (options.headingPattern) {
        await loadWithCancellation(signal, () => validation.validate(options.headingPattern));
    }
    const {bridge, rust} = await loadWithCancellation(signal, load);

    progress.stage("Reading PDF…");
    const bytes = await readPdf(file, signal);
    const raw = await bridge.extract(bytes, {
        pageHeaders: options.headers,
        ignoreUntrustedPdfText: options.ignoreUntrusted,
        signal,
        onPage: progress.page
    });
    signal.throwIfAborted();
    if (!options.reflow) return raw;

    if (showReflowStage) {
        await showSynchronousStage(progress, "Reflowing PDF text…", signal);
    }
    return options.headingPattern
        ? rust.reflow_with_heading_regex(raw, options.headers, options.compact, options.headingPattern)
        : rust.reflow(raw, options.headers, options.compact);
}

async function showSynchronousStage(progress, message, signal) {
    signal.throwIfAborted();
    progress.stage(message, false);
    // Allow the browser to draw the stage before synchronous WASM work.
    await new Promise(resolve => setTimeout(resolve, 50));
    signal.throwIfAborted();
}

let active = null;

export function initialize(dotNet, maxFileBytes) {
    const openInput = document.getElementById("text-file-input");
    const dropInput = document.getElementById("office-file-input");
    const dropZone = document.getElementById("office-drop");
    const openProgress = createProgressPanel("pdf-progress");
    const dropProgress = createProgressPanel("pdf-drop-progress");
    const pageHeaders = document.getElementById("pdf-page-headers");
    const ignoreUntrusted = document.getElementById("pdf-ignore-untrusted");
    const reflow = document.getElementById("pdf-reflow");
    const compact = document.getElementById("pdf-compact");
    const validation = attachHeadingValidation(
        document.getElementById("pdf-heading-regex"), reflow,
        document.getElementById("pdf-heading-feedback"), loadRust);
    let operation = null;
    let disposed = false;

    async function processFile(file, isDrop) {
        const controller = new AbortController();
        const {signal} = controller;
        operation = active = controller;
        const progress = isDrop ? dropProgress : openProgress;

        let started = false;
        let openedFileName = null;
        let status;

        try {
            const inputIsCurrent = isDrop ? null : window.openccDemo.captureInputRevision();
            const options = {
                headers: pageHeaders.checked,
                ignoreUntrusted: ignoreUntrusted.checked,
                reflow: reflow.checked,
                compact: reflow.checked && compact.checked,
                headingPattern: validation.pattern()
            };

            started = await dotNet.invokeMethodAsync("BeginPdfExtraction", file.name, isDrop);
            if (!started) return;
            signal.throwIfAborted();

            const text = await extractPdf(file, options, validation, progress, signal, maxFileBytes, isDrop);
            signal.throwIfAborted();

            if (isDrop) {
                await showSynchronousStage(progress, "Converting with OpenCC…", signal);
                status = await dotNet.invokeMethodAsync("ConvertPdfDrop", file.name, text);
            } else if (inputIsCurrent()) {
                window.openccDemo.setInputText(text, true);
                openedFileName = file.name;
                window.openccDemo.refreshInputCount();
                window.openccDemo.focusInput();
                status = `PDF extraction completed for ${file.name}.`;
            } else {
                status = "PDF extraction discarded because the input editor changed.";
            }
        } catch (error) {
            const task = isDrop ? "PDF conversion" : "PDF extraction";
            status = signal.aborted
                ? `${task} cancelled.`
                : `${task} failed for ${file.name}: ${error?.message ?? String(error)}`;
        } finally {
            progress.hide();
            try {
                if (started && !disposed) {
                    await dotNet.invokeMethodAsync("EndPdfExtraction", status, openedFileName);
                }
            } finally {
                operation = active = null;
            }
        }
    }

    function onFileChange(event) {
        const input = event.currentTarget;
        const file = input.files?.[0];
        const isPdf = file && /\.pdf$/i.test(file.name);
        if (!isPdf && !active) return;

        // Blazor InputFile handles other formats on this same element.
        event.stopImmediatePropagation();
        input.value = "";
        if (isPdf && !active && !disposed && !input.disabled) {
            void processFile(file, input === dropInput).catch(error => {
                if (!disposed) console.error("PDF status update failed.", error);
            });
        }
    }

    function onDragOver(event) {
        event.preventDefault();
    }

    function onDrop(event) {
        event.preventDefault();
        const file = event.dataTransfer?.files?.[0];
        if (!file || active || dropInput.disabled) return;

        const transfer = new DataTransfer();
        transfer.items.add(file);
        dropInput.files = transfer.files;
        dropInput.dispatchEvent(new Event("change", {bubbles: true}));
    }

    function cancel(event) {
        operation?.abort();
        event.currentTarget.disabled = true;
    }

    openInput.addEventListener("change", onFileChange, true);
    dropInput.addEventListener("change", onFileChange, true);
    dropZone.addEventListener("dragover", onDragOver);
    dropZone.addEventListener("drop", onDrop);
    openProgress.cancel.addEventListener("click", cancel);
    dropProgress.cancel.addEventListener("click", cancel);

    return {
        dispose() {
            disposed = true;
            validation.dispose();
            operation?.abort();
            openProgress.hide();
            dropProgress.hide();
            openInput.removeEventListener("change", onFileChange, true);
            dropInput.removeEventListener("change", onFileChange, true);
            dropZone.removeEventListener("dragover", onDragOver);
            dropZone.removeEventListener("drop", onDrop);
            openProgress.cancel.removeEventListener("click", cancel);
            dropProgress.cancel.removeEventListener("click", cancel);
        }
    };
}
