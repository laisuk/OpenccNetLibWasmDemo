# Changelog

## Unreleased

- Maintain CodeMirror character counts incrementally as text changes, including supplementary CJK and emoji.
- Reuse editor counts for file-open and conversion statistics while preserving raw CRLF counts and the large-text UTF-8 interop path.
- Start a fresh input editor session when opening a PDF, EPUB, DOCX, ODT, TXT, or MD file, reloading a different encoding, or clearing input. Manual edits, paste, and normalization remain undoable.
- Disable undo and redo history in the read-only output editor.
