import { createPdfiumLoader } from "./pdfium/pdfium_bridge.js";
import { loadClassicPdfium } from "./pdfium/load_classic_pdfium.js";

import { attachHeadingValidation, createRustLoader } from "./pdfiumHeadingValidation.js";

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
            signal.addEventListener("abort", onAbort, { once: true });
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
    signal.addEventListener("abort", abort, { once: true });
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

export function initialize(dotNet, maxFileBytes) {
    const input = document.getElementById("text-file-input");
    const panel = document.getElementById("pdf-progress");
    const progress = panel.querySelector("progress");
    const progressText = panel.querySelector('[role="status"]');
    const cancelButton = panel.querySelector("button");
    const pageHeaders = document.getElementById("pdf-page-headers");
    const ignoreUntrusted = document.getElementById("pdf-ignore-untrusted");
    const reflow = document.getElementById("pdf-reflow");
    const compact = document.getElementById("pdf-compact");
    const validation = attachHeadingValidation(
        document.getElementById("pdf-heading-regex"), reflow,
        document.getElementById("pdf-heading-feedback"), loadRust);
    let active = null;
    let disposed = false;

    function showIndeterminate(message) {
        progress.removeAttribute("value");
        progressText.textContent = message;
    }

    async function extract(file) {
        const controller = new AbortController();
        const { signal } = controller;
        active = controller;

        let started = false;
        let openedFileName = null;
        let status;

        try {
            const inputIsCurrent = window.openccDemo.captureInputRevision();
            const headers = pageHeaders.checked;
            const ignoreUntrustedPdfText = ignoreUntrusted.checked;
            const useReflow = reflow.checked;
            const compactSpacing = useReflow && compact.checked;
            const headingPattern = validation.pattern();

            started = await dotNet.invokeMethodAsync("BeginPdfExtraction", file.name);
            if (!started) return;
            signal.throwIfAborted();

            if (file.size > maxFileBytes) {
                throw new Error(`File exceeds the ${maxFileBytes / (1024 * 1024)} MiB limit.`);
            }

            showIndeterminate("Initializing PDF extraction…");
            cancelButton.disabled = false;
            panel.hidden = false;
            if (headingPattern) {
                await loadWithCancellation(signal, () => validation.validate(headingPattern));
            }
            const { bridge, rust } = await loadWithCancellation(signal, load);

            showIndeterminate("Reading PDF…");
            const bytes = await readPdf(file, signal);
            const raw = await bridge.extract(bytes, {
                pageHeaders: headers,
                ignoreUntrustedPdfText,
                signal,
                onPage(page, total) {
                    progress.max = total;
                    progress.value = page;
                    progressText.textContent = `Page ${page} of ${total} (${Math.floor(page * 100 / total)}%)`;
                }
            });
            signal.throwIfAborted();

            let text = raw;
            if (useReflow) {
                text = headingPattern
                    ? rust.reflow_with_heading_regex(raw, headers, compactSpacing, headingPattern)
                    : rust.reflow(raw, headers, compactSpacing);
            }

            if (!inputIsCurrent()) {
                status = "PDF extraction discarded because the input editor changed.";
                return;
            }

            window.openccDemo.setInputText(text, true);
            openedFileName = file.name;
            window.openccDemo.refreshInputCount();
            window.openccDemo.focusInput();
            status = `PDF extraction completed for ${file.name}.`;
        } catch (error) {
            status = signal.aborted
                ? "PDF extraction cancelled."
                : `PDF extraction failed for ${file.name}: ${error?.message ?? String(error)}`;
        } finally {
            panel.hidden = true;
            try {
                if (started && !disposed) {
                    await dotNet.invokeMethodAsync("EndPdfExtraction", status, openedFileName);
                }
            } finally {
                active = null;
            }
        }
    }

    function onFileChange(event) {
        const file = input.files?.[0];
        const isPdf = file && /\.pdf$/i.test(file.name);
        if (!isPdf && !active) return;

        // Blazor InputFile handles other formats on this same element.
        event.stopImmediatePropagation();
        input.value = "";
        if (isPdf && !active && !disposed) {
            void extract(file).catch(error => {
                if (!disposed) console.error("PDF status update failed.", error);
            });
        }
    }

    function cancel() {
        active?.abort();
        cancelButton.disabled = true;
    }

    input.addEventListener("change", onFileChange, true);
    cancelButton.addEventListener("click", cancel);

    return {
        dispose() {
            disposed = true;
            validation.dispose();
            cancel();
            panel.hidden = true;
            input.removeEventListener("change", onFileChange, true);
            cancelButton.removeEventListener("click", cancel);
        }
    };
}
