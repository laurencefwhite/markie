---
title: Markie
subtitle: A lightweight WYSIWYG Markdown editor with Word and PDF export
---

# Installing

Installers are on the [Releases](https://github.com/laurencefwhite/markie/releases) page:

* Windows (64-bit Intel and AMD): `Markie-Setup-<version>-x64.exe`
* Windows on ARM: `Markie-Setup-<version>-arm64.exe`
* Mac with Apple silicon: `Markie-<version>-arm64.dmg`
* Mac with an Intel processor: `Markie-<version>-x64.dmg`

Each installer includes pandoc, so Word export and import need nothing else. Windows on ARM uses the x64 build of pandoc, which runs under Windows' x64 emulation, because pandoc has no Windows ARM build. PDF export also needs Microsoft Word on Windows, or LibreOffice.

The installers are not code-signed:

* Windows: SmartScreen shows "Windows protected your PC". Choose More info, then Run anyway.
* Mac: macOS may refuse to open Markie the first time. Open System Settings > Privacy & Security and choose Open Anyway. If macOS says Markie "is damaged", run `xattr -cr /Applications/Markie.app` in Terminal.

The installers register Markie for `.md`, `.markdown` and `.docx` files, so it appears under "Open with".

To build the installers: `npm run dist:win` on Windows, `npm run dist:mac` on a Mac. Each first downloads pandoc into `pandoc-bin/` (`build/fetch-pandoc.js`). Pushing a tag such as `v0.1.0` builds all four on GitHub Actions and attaches them to a release of that name (`.github/workflows/release.yml`).

# Running it from source

Desktop (Electron): double-click `Markie.cmd`, or run `npm start`. A file path passed on the command line opens on start-up, so the app can be used with "Open with".

Markie runs as one window with a tab for each open document. Opening another file while Markie is running (for example by double-clicking it) adds a tab to that window; a file that is already open is shown, not opened twice. The strip of tabs appears once there is more than one. Ctrl+N opens a new tab, Ctrl+W closes the current one (the last tab closes the window), and Ctrl+Tab and Ctrl+Shift+Tab move between tabs. Each tab is asked about its own unsaved changes when it, or the window, is closed.

While Markie starts, its logo shows on a transparent splash screen; the window appears once the document is in it.

Web (same front end, exports done on the server): `npm run server`, then browse to `http://localhost:3210/`. Set `PORT` to change the port.

The app runs as `node_modules\electron\dist\Markie.exe`, a copy of Electron's executable with Markie's icon and name embedded (`build/brand-exe.js`, using rcedit), so Windows shows the Markie icon in the taskbar and "Open with". The icon source is `build/icon.svg`; `build/icon.ico` and `renderer/icon.png` are rendered from it.

After `npm install`, the `postinstall` step rebuilds `Markie.exe` and bundles the editor into `renderer/vendor/toastui-editor-all.js` (esbuild).

The ProseMirror packages are pinned (`overrides` in `package.json`) to the last releases before ProseMirror moved to ES classes in 2022 (prosemirror-state 1.3.4, model 1.16.1, view 1.23.13, transform 1.4.2, commands 1.2.2, history 1.2.0, inputrules 1.1.3, keymap 1.1.5). Toast UI Editor 3.2.2 subclasses ProseMirror's classes in the ES5 way, which fails against the later releases: selecting across table cells threw "Class constructor F cannot be invoked without 'new'". Do not lift the pins without testing a selection dragged across table cells.

# Requirements

* Node 20+ (running from source only)
* pandoc: the copy bundled with an installed Markie, otherwise pandoc on PATH (or set `MARKIE_PANDOC`)
* PDF export: Microsoft Word on Windows (COM, via `core/word_to_pdf.ps1`), otherwise LibreOffice (`soffice`). Set `MARKIE_PDF_ENGINE=libreoffice` to force LibreOffice.
* Optional: `~/.claude/tools/docx_strip_unused_styles.py` is run on each Word export if present (override with `MARKIE_STRIP_STYLES`, Python with `MARKIE_PYTHON`).

# Settings

Open with the cog button or Ctrl+,. Settings are remembered between sessions: the desktop app writes them to `settings.json` in its user data folder (`%APPDATA%\Markie`) each time one changes. "Revert to defaults" at the foot of the drawer resets all of them.

View:

* Theme – System (follows Windows), Light or Dark.
* Spelling – UK English (the default) or US English, for the spelling check in the editor. On a Mac, macOS chooses the spelling language. The web version uses the browser's.
* Text width – the width of the text column in the WYSIWYG view, as a share of the window: 40% by default. The column is centred and follows the window as it is resized, kept between 560px and 1,400px; the slider's 100% setting is full width with no cap.

Export:

* Font – applied to every style in the exported document except code styles.
* Heading numbering – 1 / 1.1 / 1.1.1; 1. / 1.1. / 1.1.1.; Part 1 / 1.1 / 1.1.1; I. / A. / 1. / (a) / (i); template default; none.
* Numbered paragraphs – body paragraphs are numbered continuously through the document. Ordered lists become the sub-levels, so a numbered paragraph followed by a list gives 19 / (a) / (i). Schemes: 1 / (a) / (i) / (A); 1. / (a) / (i) / (A); [1] / (a) / (i) / (A); 1. / a. / i. / A.; 1) / a) / i) / A).
* Word template – defaults to the bundled copy of `reference.docx` (from `Sync\Python\test\Word_tools`). Any .docx can be chosen instead.
* Show numbering in editor – previews the chosen numbering in the editor.

Exports default to the Markdown file's folder with a datetime stamp in the name.

# How export works

`core/exporter.js` runs pandoc against the Word template, then `core/docx-post.js` edits the .docx XML: adds numbering definitions, attaches heading numbering to the Heading 1–6 styles, applies paragraph numbering, sets the font, maps block quotes to the template's Quote style, gives each highlight its colour and tidies the comments. PDF export produces the .docx first and converts it with Word, so the PDF matches the Word output.

Highlights and comments in the exports:

* Word – highlights are Word highlights (yellow, bright green, turquoise, pink and red, the nearest of Word's 16 fixed colours); comments are Word comments with author, initials and date.
* PDF – highlights and comments are PDF annotations, which Edge, Acrobat and other readers can show, edit and remove. A comment is a highlight annotation carrying the comment text (yellow where the text has no highlight of its own); a comment on an empty span is a small note mark at that point.
* How the PDF annotations are placed (`core/pdf-annotate.js`): in the copy of the .docx that is converted, each highlighted or commented word is wrapped in a link to a numbered marker address. Word writes a rectangle for each link, and those links are then replaced with the annotations (pdf-lib), trimmed to the text using the character positions read by pdf.js (`core/pdf-text.js`). Real links inside a highlight keep working.

# Layout

* `electron/` – main process (the window, its tabs, file dialogs, menus, export IPC) and the preloads for a document's page and for the tab strip
* `renderer/` – the editor UI; `tools.js` is the highlight and comment tools and the floating palette; `find.js` is the find bar; `tabs.html` is the tab strip and `splash.html` the splash screen; `platform.js` supplies browser equivalents when not running in Electron
* `core/` – export pipeline, shared by Electron and the server; Word import (`importer.js`); reading comments and highlights from a PDF or Word file (`annotations.js`)
* `shared/schemes.js` – numbering schemes and fonts, used by both the exporter and the editor preview
* `shared/highlights.js` – the five highlight colours and the mapping to and from Word and PDF colours
* `server/server.js` – dependency-free HTTP server for the web version
* `templates/reference.docx` – default Word template

# Opening Word documents

Open (Ctrl+O) accepts .docx, and Markie is listed under "Open with" for .docx files (Word stays the default). The Word file is converted with pandoc (`core/importer.js`, `core/docx-import.lua`) to a new `<name>.md` beside it, with `_1`, `_2` added if that name is taken, and images in `<name>_media`. The .docx is never modified.

* Kept: headings, footnotes, highlighting (each Word colour as the nearest of the five highlight colours), comments, tables (as pipe tables), images and captions, Word styles other than the defaults (as `custom-style` blocks); Quote styles become block quotes.
* With "Numbered paragraphs" on, Word's top-level numbered paragraphs come in as plain paragraphs (the export numbers them again) and their sub-points as lists; with it off, they stay as numbered lists.
* Tracked changes are taken as accepted.
* Lost: Word's own numbering formats, comment replies as threads (each reply comes in as a separate comment on the same text), page layout and most direct formatting.

# Document map

The Map button, View > Document map or Ctrl+Shift+D opens a panel on the left (✕ closes it), with two lists:

* Headings – the headings and subheadings, indented by level and numbered as in the editor's numbering preview.
* Highlights & comments – each highlighted phrase in its colour, and each commented phrase with its comment, in document order.

A click on an entry goes to that place in the document; a click on a comment also selects it in the comments panel. The lists update as the document is edited, and whether the panel is open, and which list it shows, is remembered. The map is shown in the WYSIWYG view only (`renderer/docmap.js`).

# Highlighting and pandoc syntax

* Highlight: the toolbar button (ab) shows the current colour – yellow at first, then the colour last chosen, which is kept with the settings. A click highlights the selection in that colour (or removes it if the whole selection already has it); Ctrl+Shift+H does the same. Holding the button down opens the five colours of the Edge PDF reader (yellow, green, light blue, pink, red) and "no highlight"; the colours are also under Edit > Highlight colour. A double-click keeps the tool on, so that every selection made is highlighted, until Esc or another click on the tool. Yellow is saved as `==text==` (as in Obsidian and Typora) and the other colours as `[==text==]{.green}`, `{.blue}`, `{.pink}`, `{.red}`, which plain pandoc still reads as a (yellow) highlight. The colour values in `shared/highlights.js` are those Edge writes to a PDF.
* Underline: the toolbar button (U), the palette or Ctrl+U underlines the selection, or removes the underline if all of it is underlined. Saved as pandoc's `[text]{.underline}`, which exports to Word as single underlining and is also what Word import produces. In the Markdown view the U button wraps the selection in that syntax.
* Floating palette: selecting text shows a small palette beside it with bold, italic, underline, strikethrough, highlight and comment. The highlight and comment buttons there behave as in the toolbar. A left or right click inside highlighted text shows the same palette, and its buttons then act on the whole of that highlight; the cursor stays where it was clicked, and the palette goes away on typing or clicking elsewhere.
* Title and subtitle: the YAML `title:` and `subtitle:` are edited in place at the top of the document, styled as in the export. The T button cycles a paragraph through title, subtitle and normal, and is how a title is added to a document without one. They are written back to the YAML front matter on save; any other YAML keys are kept but only shown in the Markdown view.
* The Markdown view (Ctrl+M) is the raw pane: it shows the file exactly as it is saved, and text typed there is saved as typed.
* Paragraphs: the WYSIWYG view shows each line as a paragraph, and Enter starts a new one on the next line. pandoc reads lines with no blank line between them as one paragraph, so on saving from the WYSIWYG view two lines of running text that follow each other get a blank line between them (a `>` line in a block quote), and export shows them as the separate paragraphs the editor shows. Lists, tables, headings, footnote definitions, code, HTML and the YAML front matter are left as they are.
* Footnote markers: the editor escapes footnote markers it does not recognise (`\[^n\-camapp\]`); these are put back on saving, whatever the label. A highlight over a footnote marker is saved as one highlight containing it (`==text[^1]==`); highlights that earlier versions saved broken around a marker (`==text==[==^1]==`) are repaired on opening.
* Footnotes (`[^1]`, `[^1]: …`, `^[inline]`), superscript `^x^`, subscript `~x~` and fenced divs (`::: {custom-style="Quote"}`) stay as text in the WYSIWYG view but are styled, and are no longer escaped on save (`renderer/pandoc-ext.js`).
* pandoc attributes are applied in the WYSIWYG view and not shown; they stay in the file and can be edited in the Markdown view:
    * images – `![Name](photo.jpg){width="3cm"}` or `{width=120 height=120 .portrait}` sizes the image (a bare number is pixels; cm, mm, in, pt, em and % are used as given) and adds the class `mm-img-portrait`;
    * bracketed spans – `[text]{#id .warn key="val"}` shows only the text, with the class `mm-sp-warn` as a CSS hook; a colour class on its own, `[text]{.pink}`, is a highlight in that colour (and is saved as `[==text==]{.pink}`);
    * headings – `# Title {#intro .lead}` shows only the title.
* Headings marked `{-}` or `{.unnumbered}` are left unnumbered in the export and in the editor preview.
* Paragraphs inside a `custom-style` div take that Word style and are not given paragraph numbers.

# Comments

* Add: select text, or place the cursor for a comment on an empty span, then the toolbar button (the callout), Insert > Comment (Alt+I, then M) or Ctrl+Alt+M. The comment is typed in the Comments panel on the right.
* A double-click on the comment button keeps the tool on, so that every selection made gets a comment box, until Esc or another click on the tool.
* The commented text is tinted and starts with a small marker. Clicking the marker selects the comment's card; clicking a card brings its text to the middle of the view, where it is marked more strongly than the other comments. ✕ on a card deletes the comment; deleting the marker in the text does the same.
* The panel shows whenever the document has comments; View > Comments panel hides or shows it. Its left edge can be dragged to resize it. Until it is dragged, it takes 67% of the space between the text column and the edge of the window (at least 220px); "Revert to defaults" returns it to that.
* The author and initials come from "Comment author" and "Initials" in the settings (the Windows user name if no author is set). The same name is written to the properties of the Word and PDF exports: as the author, unless the document's YAML block has its own `author:`, and (in Word) as the person who last saved it. No other name is written to an export; the properties of the Word template are not carried over.
* Saved in pandoc's own form for Word comments, so pandoc converts them to and from Word comments without Markie: `[comment text]{.comment-start id="1" author="…" date="…"}commented text[]{.comment-end id="1"}`. A comment on an empty span has nothing between the two.
* Comments can overlap and can run across paragraphs. Comment text is a single paragraph.

# Importing comments and highlights

File > Import comments and highlights… reads a PDF or Word copy of the open document – for example an export that someone has marked up in Edge, Acrobat or Word – and adds its highlights and comments to the document in the editor. Nothing is saved until Save.

* Each highlight or comment is placed by finding its text in the document, using the text either side of it where the same words occur more than once. White space, case, quote and dash styles are ignored in the comparison.
* Colours come in as the nearest of the five highlight colours: Word's by a fixed table, a PDF's by hue (grey as yellow).
* From a PDF: highlights; comments on highlights, underlines, squiggles and strike-outs; sticky notes and text boxes (as comments on an empty span); replies (as separate comments on the same text).
* From Word: highlights and comments, in the body and in notes.
* A comment whose text cannot be found is added at the top of the document, marked "[Not placed – p. N on “…”]"; a highlight that cannot be found is left out. The status bar gives the counts.
* Importing the same file twice does not duplicate comments.

# Tables

* In the editor, a table is as wide as its contents need, up to the text width.
* In the Word and PDF exports, every table is set to Word's "AutoFit to contents".
* In both, a URL or other unbroken string of 20 characters or more may break across lines, without a hyphen, so that it does not force the table wide. In the exports this is done with zero-width spaces in the table text (after the punctuation in the string, or every 15 characters), so text copied out of an exported table carries them; link targets are not affected.

# Shortcuts

Ctrl+N new, Ctrl+O open, Ctrl+S save, Ctrl+Shift+S save as, Ctrl+W close the tab, Ctrl+Q quit, Ctrl+Tab next tab, Ctrl+F find, Ctrl+M switch view, Ctrl+, settings, Ctrl+Shift+H highlight, Ctrl+Alt+M comment, Ctrl+Shift+W export to Word, Ctrl+Shift+P export to PDF. These are handled in `renderer/app.js` ahead of the editor, which would otherwise keep some of them for itself (Ctrl+S is the editor's own strikethrough shortcut, and used to stop Save from running). Closing asks about saving only when there are unsaved changes.

Find (Ctrl+F, or Edit > Find) opens a bar at the top right of the editor: Enter goes to the next match, Shift+Enter to the previous one, and Esc closes the bar with the current match selected. The search ignores case.

Every menu and menu item has an Alt key: Alt+F, Alt+E, Alt+I and Alt+V open File, Edit, Insert and View, and the underlined letter then chooses an item (Alt+I then M inserts a comment; Alt+F then S saves).

On a Mac, Cmd takes the place of Ctrl and Option the place of Alt in all of these. A Mac has no Alt-key menus, so the Option pairs (Option+I then M, and so on) are handled by Markie itself, in `renderer/app.js`; the Mac keys have not been tried on a Mac.

# Links

A click on a link in the WYSIWYG view opens it:

* a web address in the default browser, and a `mailto:` address in the mail program;
* a Markdown or text file in a tab;
* any other file, or a folder, as Windows would open it. A program or script (.exe, .bat, .ps1, .lnk and the like) runs only after a warning.

A local file can be given as a `file:` address in any of its spellings (`file:///C:/…`, `file:\\\C:\…`, `file://server/share/…`), as a full path, or as a path relative to the document's folder. A file that does not exist is reported in the status bar. Other kinds of address (such as `ftp:`) do not open.

A click that ends a selection does not open the link, so the text of a link can still be selected; its address is edited in the Markdown view or with the toolbar's link button. A web address typed without link markup is plain text, as it is for pandoc, and does not open.

# Errors

A save that fails (for example because the file is locked by another program) is reported in the status bar and leaves the document marked as unsaved. Any other unexpected error is shown there too.

# Known limitations

* Pandoc syntax other than the items above is shown as plain text in the WYSIWYG view and may be escaped on save; use the Markdown view for it.
* Saving from the WYSIWYG view normalises some Markdown (for example table separator rows become `| --- |`).
* The web version does not accept a custom template path; it uses the bundled template, and it does not import Word documents or comments and highlights.
* Word does not keep a comment that sits inside a footnote (the PDF export does).
* In the PDF export, a comment that covers both highlighted and plain text is drawn on the plain part only, and a second comment on the same words is attached without drawing the highlight twice.
* A PDF whose text is not in reading order, or is a scan, may give annotations that cannot be placed.
* Unnumbered headings (`{-}`) in a Word document come back as ordinary headings.

# Licence

Copyright © 2027 Laurence White.

Markie is free software: you can redistribute it and modify it under the terms of the GNU Affero General Public License, version 3 (see `LICENSE`). It comes with no warranty. Anyone who distributes a modified version, or runs one as a service over a network, must make their source code available under the same licence.

The installers include pandoc, which is free software under the GNU General Public License, version 2 or later: its licence and a link to its source code are installed with it, in the `pandoc` folder of Markie's resources.
