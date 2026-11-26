# OpenccNetLib WASM Demo

A browser-based live demo for **OpenccNetLib**, running entirely client-side with Blazor WebAssembly.

The demo supports high-performance Simplified/Traditional Chinese conversion, punctuation conversion, Unicode
compatibility normalization, local document conversion for DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, and text files;
and direct text extraction from DOCX, ODT, EPUB, and PDF into the Input Editor.

**Nothing is uploaded.** Text and documents are processed locally in your browser.

## **Live Demo**

**https://laisuk.github.io/OpenccNetLibWasmDemo/**

> The public demo is published as a WebAssembly AOT build for
> substantially better conversion performance.

## **Features**

- OpenccNetLib Simplified/Traditional Chinese conversion
- All supported OpenccNetLib conversion configurations
- Optional punctuation conversion
- Unicode compatibility normalization
- Extended Unicode compatibility normalization
- CJK language detection
- Large-text editing with CodeMirror
- Responsive interface with System, Light, and Dark themes
- In-memory custom dictionaries with Append and Override modes
- Multiple custom dictionary cards with selectable dictionary slots
- TAB-separated dictionary entries with cursor-aware Tab insertion
- Custom dictionary validation with transactional Apply and Reset
- Automatic TXT/MD encoding detection with manual encoding selection
- Raw text-file byte preservation for encoding recovery
- DOCX, ODT, EPUB, and PDF text extraction directly into the Input Editor
- DOCX list numbering, nested lists, Unicode bullets, and table text extraction
- EPUB text extraction in spine reading order
- DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, TXT, and MD conversion
- PDF extraction and `OpenCC` conversion to downloadable UTF-8 TXT
- Converted document download
- Browser-local processing with no server upload
- Static-site compatible
- WebAssembly AOT deployment

## Opening and converting files

The demo provides two independent file workflows:

| Workflow  | Supported formats                                   | Result                                                    |
|-----------|-----------------------------------------------------|-----------------------------------------------------------|
| Open File | TXT, MD, DOCX, ODT, EPUB, PDF                       | Extracted text in the Input Editor                        |
| Drop Zone | DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, TXT, MD, PDF | Converted file available for download (UTF-8 TXT for PDF) |

Use **Open File** to extract document text without automatically converting or normalizing it.
The extracted text can be edited, normalized, or converted using the selected `Opencc` configuration,
punctuation option, and applied custom dictionaries. Extraction produces plain text rather than a
formatted document preview.

- DOCX: paragraphs, list numbering, nested lists, Unicode bullets, and tab-separated table cells.
- ODT: paragraphs, headings, whitespace, lists, and tab-separated table cells.
- EPUB: chapters in spine reading order, with navigation documents skipped by default.

The Encoding selector applies to TXT/MD decoding only. DOCX, ODT, and EPUB handle their internal
encodings through their document parsers. Opening these formats neither changes the selected
encoding nor retains the original package bytes for re-decoding. Changing Encoding afterward
leaves the extracted editor text unchanged.

Use the **Drop Zone** to convert and download a file. Office and EPUB documents keep their original
formats. PDFs are extracted and converted to UTF-8 TXT without changing either editor.

### PDF options and limits

Both PDF workflows use the same extraction options. Add page headers, ignore untrusted PDF text,
or enable CJK paragraph reflow. Reflow also supports compact paragraph spacing and an optional
custom heading regex. A blank regex uses built-in headings. Nonblank patterns are validated using
Rust regex syntax. PDF processing ignores the TXT/MD encoding controls.

**Open File** puts extracted PDF text in the Input Editor. **Drop Zone** applies the selected
`OpenCC` config, punctuation setting, and applied dictionaries to the extracted text, then makes
a UTF-8 TXT download available. The Convert filename option also applies to the PDF's filename
stem, with punctuation conversion disabled for the stem.

The 512 MiB input cap applies to PDFs. Practical limits can be lowered because the browser holds
the original data, PDFium's copy, and the resulting text in memory. Drop Zone conversion also
needs memory for interop, the converted text, and the download Blob. Each workflow loads PDFium
on demand and reuses it for later files.

Cancel is available during runtime initialization, file reading, and page extraction. Extraction
can stop between pages. Drop Zone reflow and `OpenCC` conversion run synchronously, and their
progress stages cannot be interrupted.

## Performance

The GitHub Pages demo uses **WebAssembly AOT compilation**.

On a 13th Gen Intel Core i5-13400, representative browser measurements include:

``` text
t2s, 1,108,590 characters
76.90 ms
14.42M chars/sec

t2s + punctuation, 2,270,784 characters
197.70 ms
11.49M chars/sec
```

A roughly 500K-character EPUB converted from Traditional to Simplified Chinese in about **83.6 ms** in the same AOT
build.

These are browser-side measurements from the live Blazor WebAssembly conversion path. Actual performance varies by
browser, CPU, input text, conversion configuration, and whether the relevant conversion plan has already been
initialized.

## Architecture

The application is a static Blazor WebAssembly site. OpenccNetLib and the document converters execute locally in the
browser.

Large input and output strings are owned by CodeMirror rather than Blazor component state. C# transfers text across JS
interop only when an operation requires it, such as opening or decoding a file, normalization, conversion, copying, or
clearing.

This avoids re-rendering multi-megabyte editor content through the Blazor render tree and keeps large-text interaction
responsive.

CodeMirror is loaded through ES modules by `wwwroot/demoInterop.js`.

### Reusable document extraction helpers

`Helpers/OpenXmlHelper.cs` and `Helpers/EpubHelper.cs` reuse the platform-independent C# extraction
logic from the desktop application. They use built-in .NET ZIP and XML APIs, with no additional
NuGet packages or separate WebAssembly runtime required.

The extraction APIs accept file paths, byte arrays, or streams and delegate to a single
stream-based implementation per format:

```csharp
var docxText = OpenXmlHelper.ExtractDocxAllText(bytes);
var odtText = OpenXmlHelper.ExtractOdtAllText(bytes);
var epubText = EpubHelper.ExtractEpubAllText(bytes);
```

The byte-array overloads wrap the existing buffer in a read-only `MemoryStream` without copying
it. Stream overloads leave caller-owned streams open. `Pages/Home.razor` dispatches by file format
and sends extracted text through the existing CodeMirror interop. The helpers are imported through
`_Imports.razor` using the `OpenccNetLibWasmDemo.Helpers` namespace.

The existing 512 MiB input-file limit applies; practical limits also depend on browser memory
and decompressed document size.

## Development

Requirements:

- .NET 10 SDK
- OpenccNetLib 1.7.0 or later

Run locally:

``` powershell
dotnet run
```

For meaningful WebAssembly performance testing, use a published Release build rather than the development server.

Normal Release publish:

``` powershell
dotnet publish -c Release
```

WebAssembly AOT publish:

``` powershell
dotnet workload install wasm-tools
dotnet publish -c Release -p:RunAOTCompilation=true
```

The static site is generated under:

``` text
bin/Release/net10.0/publish/wwwroot/
```

## Local CLI

The separate .NET 10 console project in `cli/` uses the same bundled library.
It is excluded from the Blazor build and published web assets. The existing
GitHub Pages/AOT workflow remains unchanged.

``` powershell
dotnet build cli/OpenccNetCli.csproj -c Release
dotnet cli/bin/Release/net10.0/opencc-net.dll --help
dotnet cli/bin/Release/net10.0/opencc-net.dll convert -i input.txt -o output.txt -c s2tw -p
dotnet cli/bin/Release/net10.0/opencc-net.dll office -i 软件手册.docx -c s2t --convert-filename
```

For a directly runnable local executable (requires the .NET 10 runtime):

``` powershell
dotnet publish cli/OpenccNetCli.csproj -c Release -o cli/bin/local
./cli/bin/local/opencc-net.exe convert -i input.txt -o output.txt -c t2s
```

`convert` reads stdin when `-i` is omitted and writes stdout when `-o` is omitted.
For pipelines, invoke the built executable or DLL directly to avoid build messages
in stdout. Diagnostics go to stderr; success exits with 0 and errors with 1.
Input and output must have different paths. Existing output files are replaced.

Options mirror the reference JavaScript CLI: punctuation, IDS preservation,
compatibility normalization, detofu thresholds, repeatable custom dictionaries,
Office format selection, font preservation, and generated filename conversion.
Extended normalization takes priority over basic normalization; the pipeline is
normalization, conversion, then detofu. Custom dictionaries use
`-D slot:append:dictionary.txt` or `-D slot:override:dictionary.txt`.

Both `--in-enc` and `--out-enc` accept UTF-8 (default), UTF-16LE, Latin-1,
ASCII, GB18030, GBK/GB2312 (mapped to GB18030), Big5, and Shift-JIS; see
`--help` for spellings. Output encoding applies to files **and stdout**, without
a BOM. Invalid byte sequences and characters unavailable in the output encoding
are errors. Office/EPUB packages handle their own internal encodings.

Office conversion supports DOCX, XLSX, PPTX, ODT, ODS, ODP, and EPUB. When output
is omitted it uses `<input-stem>_converted.<format>` beside the input; `-F`
converts that generated stem. An explicit output name without an extension gains
the selected format extension. Fonts are preserved unless `--no-keep-font` is set.

Run the CLI integration checks after building with:

``` powershell
python cli/smoke_test.py
```

### `s2twp` DLL / browser-cache regression

This Node.js check asserts that `支持` with `s2twp` returns `支持` rather than
the previous `支援`. It rebuilds the CLI and checks that its copied library has
the same SHA-256 as `lib/OpenccNetLib.dll` before executing the conversion:

``` powershell
node cli/regression-s2twp.mjs
```

No npm packages are needed for that check. A failure here means the repository
DLL itself still has old/regressed conversion behavior, independent of browser
caching. The check reports the DLL hash and exits with 1 on failure (0 on success).

To also execute the actual Blazor conversion in a fresh browser, install Playwright
locally under the excluded CLI folder. Use installed Edge with `--browser-channel
msedge` (or Chrome with `--browser-channel chrome`):

``` powershell
npm install --no-save --package-lock=false --prefix cli playwright
node cli/regression-s2twp.mjs --published bin/Release/net10.0/publish/wwwroot --browser-channel msedge
node cli/regression-s2twp.mjs --url https://laisuk.github.io/OpenccNetLibWasmDemo/ --browser-channel msedge
```

Alternatively, install Playwright's Chromium using `npx --prefix cli playwright
install chromium` and omit `--browser-channel`. Node.js 20+, .NET 10, and access to
the demo's external CodeMirror modules are required. `--published` tests existing
publish output without rebuilding it, using a temporary localhost server;
`--url` tests an already running local or deployed demo. Both can be used together.
Browser runs use isolated contexts, block service workers, disable the HTTP cache,
and report loaded library/runtime asset URLs. They do not clear your normal browser.

Interpret results:

| DLL    | Fresh WASM                   | Meaning                                                                                        |
|--------|------------------------------|------------------------------------------------------------------------------------------------|
| `支援` | Any                          | Source DLL still has old/regressed behavior; update the library first.                         |
| `支持` | Local publish returns `支援` | Local WASM publish is stale; rebuild/publish.                                                  |
| `支持` | Demo URL returns `支援`      | Server/CDN serves old behavior; redeploy/check hosting caches.                                 |
| `支持` | Demo URL returns `支持`      | Current served build passes. An older open tab returning `支援` has stale loaded assets/state. |

These checks diagnose behavior rather than claiming a version number uniquely
identifies the library. A fresh-browser failure cannot be attributed solely to an
existing user's browser cache. The tests and optional npm packages are excluded
from the browser build; the deployment workflow is unchanged.

## GitHub Pages deployment

The public demo is built and deployed by GitHub Actions. Generated AOT publish output is uploaded directly as a GitHub
Pages artifact and is **not committed to the repository**.

This keeps large generated WebAssembly binaries out of Git history while still serving the optimized AOT build to users.

## CodeMirror integration

No CodeMirror `<script>` tags are required in `wwwroot/index.html`.

Load the demo interop script before `</body>`:

``` html
<script src="demoInterop.js"></script>
```

`demoInterop.js` dynamically imports the required CodeMirror modules from esm.sh.

## OpenccNetLib

This repository is a live browser demo for OpenccNetLib. The library itself is distributed separately through NuGet.

### Theme, text encoding and custom dictionaries

The Theme selector supports System (default), Light and Dark using Bootstrap 5.3 color modes.
Only the theme preference is stored in localStorage. System mode follows OS changes without
recreating CodeMirror editors. `wwwroot/theme.js` runs before stylesheets to apply the initial mode.

The document drop zone automatically detects TXT/MD encodings by default using the existing
`CjkEncodingDetector.cs` (the same detector from which the Rust demo's JavaScript module was
ported). Disable the checkbox to use the Encoding selector. Inconclusive detection requests
manual selection rather than assuming UTF-8. Decoding rejects malformed input. TXT/MD results
are UTF-8; Office/EPUB processing retains its existing pipeline. Open File retains undecoded
bytes when TXT/MD detection is inconclusive so changing Encoding can recover the text. Document
extraction bypasses this encoding-recovery path.

Custom dictionary cards contain exact source TAB target entries. Blank and # comment lines
are ignored; one initial BOM is accepted. Spaces and additional tabs are preserved, unlike the
Rust demo's trimmed entries, because OpenccNetLib's Pairs API uses exact strings. Repeated
source keys use the last entry. Empty dictionaries, missing separators, empty source/target,
inactive slots and duplicate slots are rejected with card/line context where applicable.
Append merges a slot; Override replaces its entire contents. Only supported active slots are
listed. All entries stay in memory and are passed exclusively through `CustomDictSpec.Pairs`.
Apply constructs a candidate from the base converter before replacing the active converter.
Reset restores the base and retains draft cards. Both operations preserve config and IDS
settings; punctuation stays a separate per-conversion option. No dictionary settings or entries
are automatically persisted. Text and Office/EPUB conversion share the active converter.

Focused checks (no additional test packages required):

```powershell
dotnet build
dotnet run --project tests/Regression.csproj
node tests/theme.mjs
node --check wwwroot/demoInterop.js
dotnet build cli/OpenccNetCli.csproj -c Release
python cli/smoke_test.py
```

The focused runner covers parsing, exact whitespace, validation failure retaining the active
converter, Append/Override, config switching, reset, custom DOCX conversion, supported legacy
CJK detection, Unicode BOMs, manual decoding and inconclusive/malformed input. Theme checks
exercise initialization, system changes, stored preferences and unavailable storage. Real
browser/iPhone Safari layout, clipboard and download behavior require a browser smoke check.

For document extraction, also check DOCX bullets and nested numbering (including numbering resets),
ODT paragraphs and tables, and EPUB chapter ordering. Open a TXT/MD file followed by a document,
then change Encoding and confirm the extracted text remains unchanged. Verify that the Drop Zone
still converts documents in their original format.
