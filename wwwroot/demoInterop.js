window.openccDemo = (() => {
    const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let editorLeft = null;
    let editorRight = null;
    let preservedInputText = null;
    let preservedOutputText = null;
    let openedTextChangedCallback = null;
    let addToHistoryAnnotation = null;
    let inputRevision = 0;
    let settingFileInput = false;

    let preservedOfficeInputName = "";
    let preservedDownloadBlob = null;
    let preservedDownloadUrl = null;
    let preservedDownloadName = "";
    let preservedDownloadContentType = "";


    async function ensureCodeMirror() {
        const [
            stateModule,
            viewModule,
            commandsModule
        ] = await Promise.all([
            import("https://esm.sh/@codemirror/state"),
            import("https://esm.sh/@codemirror/view"),
            import("https://esm.sh/@codemirror/commands")
        ]);

        return {
            EditorState: stateModule.EditorState,
            Transaction: stateModule.Transaction,
            EditorView: viewModule.EditorView,
            keymap: viewModule.keymap,
            lineNumbers: viewModule.lineNumbers,
            defaultKeymap: commandsModule.defaultKeymap,
            history: commandsModule.history,
            historyKeymap: commandsModule.historyKeymap
        };
    }

    async function initializeEditors(leftId, rightId, initialText) {
        if (editorLeft && editorRight &&
            editorLeft.dom.isConnected &&
            editorRight.dom.isConnected) {
            return;
        }

        if (editorLeft) {
            preservedInputText = editorLeft.state.doc.toString();
            editorLeft.destroy();
            editorLeft = null;
        }

        if (editorRight) {
            preservedOutputText = editorRight.state.doc.toString();
            editorRight.destroy();
            editorRight = null;
        }

        const {
            EditorState,
            Transaction,
            EditorView,
            keymap,
            lineNumbers,
            defaultKeymap,
            history,
            historyKeymap
        } = await ensureCodeMirror();

        addToHistoryAnnotation = Transaction.addToHistory;

        function createEditor(
            parent,
            text,
            readOnly,
            onDocChanged = null,
            countElementId = null,
            debounceMs = 0
        ) {
            let countTimer = null;

            const extensions = [
                lineNumbers(),
                history(),
                keymap.of([
                    ...defaultKeymap,
                    ...historyKeymap
                ]),
                EditorView.lineWrapping,
                EditorView.editable.of(!readOnly),
                EditorState.readOnly.of(readOnly)
            ];

            if (onDocChanged || countElementId) {
                extensions.push(
                    EditorView.updateListener.of(update => {
                        if (!update.docChanged) return;

                        if (countElementId) {
                            const refreshCount = () => {
                                updateCharacterCount(
                                    countElementId,
                                    update.view.state.doc
                                );
                            };

                            if (debounceMs > 0) {
                                clearTimeout(countTimer);
                                countTimer = setTimeout(
                                    refreshCount,
                                    debounceMs
                                );
                            } else {
                                refreshCount();
                            }
                        }

                        onDocChanged?.();
                    })
                );
            }

            const editor = new EditorView({
                parent,
                state: EditorState.create({
                    doc: text ?? "",
                    extensions
                })
            });

            if (countElementId) {
                updateCharacterCount(countElementId, editor.state.doc);
            }

            return editor;
        }

        const leftHost = document.getElementById(leftId);
        const rightHost = document.getElementById(rightId);

        if (!leftHost || !rightHost) {
            throw new Error("CodeMirror editor host element not found.");
        }

        editorLeft = createEditor(
            leftHost,
            preservedInputText ?? initialText ?? "",
            false,
            () => {
                inputRevision++;
                if (!settingFileInput) {
                    openedTextChangedCallback?.();
                }
            },
            "inputCount",
            150
        );

        editorRight = createEditor(
            rightHost,
            preservedOutputText ?? "",
            true,
            null,
            "outputCount"
        );

    }

    function requireEditor(editor, name) {
        if (!editor) {
            throw new Error(`${name} is not initialized.`);
        }

        return editor;
    }

    function getEditorText(editor) {
        return editor.state.doc.toString();
    }

    function setEditorText(editor, text, addToHistory = true) {
        editor.dispatch({
            changes: {
                from: 0,
                to: editor.state.doc.length,
                insert: text ?? ""
            },
            annotations: addToHistoryAnnotation.of(addToHistory)
        });
    }

    function setInputText(text, fromFile = false) {
        // File workflows update their filename and retained bytes after this dispatch.
        settingFileInput = fromFile;
        try {
            setEditorText(requireEditor(editorLeft, "Input editor"), text);
        } finally {
            settingFileInput = false;
        }
    }

    function setOutputText(text) {
        setEditorText(requireEditor(editorRight, "Output editor"), text, false);
    }

    function countUnicodeCharacters(doc) {
        let count = 0;

        for (const line of doc.iterLines()) {
            for (const _ of line) {
                count++;
            }
            count++; // Line separator
        }

        return count > 0 ? count - 1 : 0;
    }

    function updateCharacterCount(elementId, doc) {
        const element = document.getElementById(elementId);
        if (!element) return;

        const count = countUnicodeCharacters(doc);
        element.textContent = `(${count.toLocaleString()} characters)`;
    }

    return {
        insertDictionaryTab(id) {
            const textarea = document.getElementById(id);
            if (!textarea) throw new Error("Dictionary entries field not found.");
            const start = textarea.selectionStart;
            const end = textarea.selectionEnd;
            textarea.focus({preventScroll: true});
            textarea.setRangeText("\t", start, end, "end");
            textarea.dispatchEvent(new Event("input", {bubbles: true}));
            return textarea.value;
        },
        initializeEditors,

        setInputChangedCallback: function (dotNetRef, methodName) {
            if (!dotNetRef || !methodName) {
                openedTextChangedCallback = null;
                return;
            }

            openedTextChangedCallback = () => {
                void dotNetRef.invokeMethodAsync(methodName);
            };
        },

        clearInputChangedCallback: function () {
            openedTextChangedCallback = null;
        },

        getInputText: function () {
            return getEditorText(requireEditor(editorLeft, "Input editor"));
        },

        getOutputText: function () {
            return getEditorText(requireEditor(editorRight, "Output editor"));
        },

        setInputText,

        setInputEditorUtf8(bytes, fromFile = false) {
            setInputText(utf8Decoder.decode(bytes), fromFile);
        },

        captureInputRevision: function () {
            const editor = requireEditor(editorLeft, "Input editor");
            const revision = inputRevision;
            return () => editor === editorLeft && editor.dom.isConnected && revision === inputRevision;
        },

        refreshInputCount: function () {
            updateCharacterCount("inputCount", requireEditor(editorLeft, "Input editor").state.doc);
        },

        setOutputText,

        setOutputEditorUtf8(bytes) {
            setOutputText(utf8Decoder.decode(bytes));
        },

        clearInput: function () {
            setEditorText(requireEditor(editorLeft, "Input editor"), "");
        },

        resetTextFileInput: function () {
            const input = document.getElementById("text-file-input");
            if (input) {
                input.value = "";
            }
        },

        clearOutput: function () {
            setEditorText(
                requireEditor(editorRight, "Output editor"),
                "",
                false);
        },

        clearPreservedEditorText: function () {
            preservedInputText = null;
            preservedOutputText = null;
        },

        focusInput: function () {
            requireEditor(editorLeft, "Input editor").focus();
        },

        focusOutput: function () {
            requireEditor(editorRight, "Output editor").focus();
        },

        pasteToInput: async function () {
            const text = await navigator.clipboard.readText();
            setEditorText(requireEditor(editorLeft, "Input editor"), text);
        },

        copyOutput: async function () {
            const text = getEditorText(requireEditor(editorRight, "Output editor"));
            await navigator.clipboard.writeText(text);
        },

        nextFrame: function () {
            return new Promise(resolve => requestAnimationFrame(() => resolve()));
        },

        downloadBytes: function (fileName, contentType, bytes) {
            const blob = new Blob(
                [bytes],
                {type: contentType || "application/octet-stream"});

            const url = URL.createObjectURL(blob);

            try {
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = fileName || "download";
                anchor.style.display = "none";

                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
            } finally {
                setTimeout(() => URL.revokeObjectURL(url), 0);
            }
        },

        preserveOfficeResult: function (
            inputName,
            outputName,
            contentType,
            bytes) {

            const type = contentType || "application/octet-stream";
            const blob = new Blob([bytes], {type});
            const url = URL.createObjectURL(blob);
            if (preservedDownloadUrl) {
                URL.revokeObjectURL(preservedDownloadUrl);
            }

            preservedOfficeInputName = inputName || "";
            preservedDownloadName = outputName || "converted";
            preservedDownloadContentType = type;
            preservedDownloadBlob = blob;
            preservedDownloadUrl = url;
        },

        getPreservedOfficeState: function () {
            if (!preservedDownloadBlob) {
                return null;
            }

            return {
                inputName: preservedOfficeInputName,
                outputName: preservedDownloadName,
                contentType: preservedDownloadContentType,
            };
        },

        downloadPreservedOfficeResult: function () {
            if (!preservedDownloadUrl || !preservedDownloadBlob) {
                return false;
            }

            const anchor = document.createElement("a");
            anchor.href = preservedDownloadUrl;
            anchor.download = preservedDownloadName || "converted";
            anchor.style.display = "none";

            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();

            return true;
        },

        clearPreservedOfficeState: function () {
            preservedOfficeInputName = "";
            preservedDownloadBlob = null;
            preservedDownloadName = "";
            preservedDownloadContentType = "";

            if (preservedDownloadUrl) {
                URL.revokeObjectURL(preservedDownloadUrl);
                preservedDownloadUrl = null;
            }
        },

    };
})();
