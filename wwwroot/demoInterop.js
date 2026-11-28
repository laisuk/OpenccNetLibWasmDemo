window.openccDemo = (() => {
    const utf8Decoder = new TextDecoder("utf-8", {ignoreBOM: true});
    let editorLeft = null;
    let editorRight = null;
    let preservedInputText = null;
    let preservedOutputText = null;
    let openedTextChangedCallback = null;
    let hasOpenedInputSource = false;
    let createInputState;
    let replacementCharacterCount;
    let editorCharacterCount;
    let inputRevision = 0;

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
            Annotation: stateModule.Annotation,
            StateField: stateModule.StateField,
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
            Annotation,
            StateField,
            EditorView,
            keymap,
            lineNumbers,
            defaultKeymap,
            history,
            historyKeymap
        } = await ensureCodeMirror();

        replacementCharacterCount ??= Annotation.define();
        editorCharacterCount ??= createCharacterCountField(StateField);

        function createExtensions(readOnly, countElementId) {
            const extensions = [
                lineNumbers(),
                editorCharacterCount,
                keymap.of([
                    ...defaultKeymap,
                    ...(readOnly ? [] : historyKeymap)
                ]),
                EditorView.lineWrapping,
                EditorView.editable.of(!readOnly),
                EditorState.readOnly.of(readOnly),
                EditorView.updateListener.of(update => {
                    if (!update.docChanged) return;

                    updateCharacterCount(countElementId, update.state.field(editorCharacterCount));
                    if (!readOnly) recordInputEdit();
                })
            ];

            if (!readOnly) extensions.push(history());
            return extensions;
        }

        const leftHost = document.getElementById(leftId);
        const rightHost = document.getElementById(rightId);

        if (!leftHost || !rightHost) {
            throw new Error("CodeMirror editor host element not found.");
        }

        const inputExtensions = createExtensions(false, "inputCount");
        createInputState = doc => EditorState.create({doc, extensions: inputExtensions});
        const left = new EditorView({
            parent: leftHost,
            state: createInputState(preservedInputText ?? initialText ?? "")
        });
        try {
            editorRight = new EditorView({
                parent: rightHost,
                state: EditorState.create({
                    doc: preservedOutputText ?? "",
                    extensions: createExtensions(true, "outputCount")
                })
            });
        } catch (error) {
            left.destroy();
            throw error;
        }
        editorLeft = left;
        updateCharacterCount("inputCount", editorLeft.state.field(editorCharacterCount));
        updateCharacterCount("outputCount", editorRight.state.field(editorCharacterCount));
        preservedInputText = null;
        preservedOutputText = null;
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

    function setEditorText(editor, text) {
        text ??= "";
        const doc = editor.state.toText(text);
        const count = countDocumentCodePoints(doc);
        editor.dispatch({
            changes: {
                from: 0,
                to: editor.state.doc.length,
                insert: doc
            },
            annotations: replacementCharacterCount.of(count)
        });

        // Status messages count raw CRLF as two characters, while CodeMirror uses one.
        return count + (text.length - doc.length);
    }

    function recordInputEdit() {
        inputRevision++;
        if (!hasOpenedInputSource) return;

        hasOpenedInputSource = false;
        openedTextChangedCallback?.();
    }

    function resetInputDocument(text, fromFile) {
        const editor = requireEditor(editorLeft, "Input editor");
        text ??= "";
        const state = createInputState(text);
        editor.setState(state);

        // setState does not run the document-change update listener.
        const count = state.field(editorCharacterCount);
        updateCharacterCount("inputCount", count);
        inputRevision++;
        hasOpenedInputSource = fromFile;
        return count + (text.length - state.doc.length);
    }

    function setInputText(text, fromFile = false) {
        if (fromFile) return resetInputDocument(text, true);

        const editor = requireEditor(editorLeft, "Input editor");
        // The .NET caller clears its metadata after paste or normalization.
        const hadSource = hasOpenedInputSource;
        hasOpenedInputSource = false;
        try {
            return setEditorText(editor, text);
        } catch (error) {
            hasOpenedInputSource = hadSource;
            throw error;
        }
    }

    function setOutputText(text) {
        return setEditorText(requireEditor(editorRight, "Output editor"), text);
    }

    function createCharacterCountField(StateField) {
        return StateField.define({
            create(state) {
                return countDocumentCodePoints(state.doc);
            },
            update(count, update) {
                if (!update.docChanged) return count;

                const oldDoc = update.startState.doc;
                const newDoc = update.newDoc;
                update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
                    if (fromA === 0 && toA === oldDoc.length) {
                        count = update.annotation(replacementCharacterCount) ??
                            countDocumentCodePoints(inserted);
                        return;
                    }

                    // Range counts omit pairs that cross an edit boundary.
                    count += countDocumentCodePoints(inserted) -
                        countDocumentCodePoints(oldDoc, fromA, toA) +
                        countBoundaryPairs(oldDoc, fromA, toA) -
                        countBoundaryPairs(newDoc, fromB, toB);
                });
                return count;
            }
        });
    }

    function isSurrogatePair(first, second) {
        return first >= 0xD800 && first <= 0xDBFF && second >= 0xDC00 && second <= 0xDFFF;
    }

    function countDocumentCodePoints(doc, from = 0, to = doc.length) {
        let count = to - from;
        let previous = -1;
        const cursor = doc.iterRange(from, to);
        while (!cursor.next().done) {
            const chunk = cursor.value;
            for (let i = 0; i < chunk.length; i++) {
                const current = chunk.charCodeAt(i);
                if (isSurrogatePair(previous, current)) count--;
                previous = current;
            }
        }
        return count;
    }

    function countBoundaryPairs(doc, from, to) {
        // An empty range has one boundary. A nonempty range has two.
        return pairAcross(from) + (from === to ? 0 : pairAcross(to));

        function pairAcross(pos) {
            if (pos === 0 || pos === doc.length) return 0;
            const pair = doc.sliceString(pos - 1, pos + 1);
            return Number(isSurrogatePair(pair.charCodeAt(0), pair.charCodeAt(1)));
        }
    }

    function updateCharacterCount(elementId, count) {
        const element = document.getElementById(elementId);
        if (element) {
            element.textContent = `(${count.toLocaleString()} characters)`;
        }
    }

    function resetTextFileInput() {
        const input = document.getElementById("text-file-input");
        if (input) input.value = "";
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
            hasOpenedInputSource = false;
            openedTextChangedCallback = () => {
                // Synchronous WASM interop ties invalidation to this edit.
                dotNetRef.invokeMethod(methodName);
            };
        },

        clearInputChangedCallback: function () {
            openedTextChangedCallback = null;
            hasOpenedInputSource = false;
        },

        setHasOpenedInputSource: function (hasSource) {
            hasOpenedInputSource = hasSource;
        },

        getInputText: function () {
            return getEditorText(requireEditor(editorLeft, "Input editor"));
        },

        getInputSnapshot() {
            const state = requireEditor(editorLeft, "Input editor").state;
            return {text: state.doc.toString(), characterCount: state.field(editorCharacterCount)};
        },

        getOutputText: function () {
            return getEditorText(requireEditor(editorRight, "Output editor"));
        },

        setInputText,

        setInputEditorUtf8(bytes, fromFile = false) {
            return setInputText(utf8Decoder.decode(bytes), fromFile);
        },

        captureInputRevision: function () {
            const editor = requireEditor(editorLeft, "Input editor");
            const revision = inputRevision;
            return () => editor === editorLeft && editor.dom.isConnected && revision === inputRevision;
        },

        setOutputText,

        setOutputEditorUtf8(bytes) {
            return setOutputText(utf8Decoder.decode(bytes));
        },

        clearInput: function () {
            resetInputDocument("", false);
            resetTextFileInput();
        },

        clearOutput: function () {
            setOutputText("");
        },

        focusOutput: function () {
            requireEditor(editorRight, "Output editor").focus();
        },

        pasteToInput: async function () {
            const editor = requireEditor(editorLeft, "Input editor");
            const callback = openedTextChangedCallback;
            const text = await navigator.clipboard.readText();
            if (editor !== editorLeft || !editor.dom.isConnected || callback !== openedTextChangedCallback) {
                return;
            }
            setInputText(text);
            resetTextFileInput();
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
