# Publishing to Figma Community

What's already in place for review, and what you still need to do in Figma.

## Already handled in the code

- **Manifest:** `documentAccess: "dynamic-page"` (required for new plugins), `editorType: ["figma"]`, and `networkAccess` limited to `https://api.fontsource.org` and `https://cdn.jsdelivr.net` with a reason (font downloads only).
- **Dynamic page loading:** the plugin only reads the current page's selection. It needs no other pages and no `documentchange` events.
- **No developer errors in the UI:** failures say what went wrong and what to do. Raw errors only go to the console.
- **The user's file is always restored:** text layers are hidden (opacity 0) only while each frame is rasterized. They're restored after the export, when the plugin closes, and on the next launch if Figma quit mid-export.
- **Read-only layers:** a text layer the plugin can't edit stays in the image and isn't drawn twice.
- **Performance:** the font check waits for the selection to settle, and nothing runs in the background.
- **Offline:** eight popular families (all with Vietnamese) are bundled, and downloaded fonts are cached, so the plugin works with no connection. When a font can't be downloaded, the warning says the user is offline and the text stays visible in the image.
- **Size:** the build is about 4.5 MB (fonts about 3 MB), well under Figma's 15 MB plugin limit. Other fonts are downloaded instead of bundled to keep it that way.
- **Storage:** downloaded fonts are cached in `figma.clientStorage` under a 4 MB budget (oldest dropped first), inside Figma's 5 MB per-plugin allowance. The export recovery note is split into entries under the 100 kB `setPluginData` limit.
- **Native look:** Figma UI3 theme colors and sizes, light and dark, as the review guidelines recommend.
- **Licenses:** the bundled fonts (all SIL OFL 1.1), pdf-lib (MIT) and fontkit (MIT) notices are in `THIRD_PARTY_NOTICES.md` and in a banner inside the bundle.

## You need to do these

1. **Plugin ID:** done. `manifest.json` already holds the real plugin `id` from Figma, so leave it as is.
2. **Build:** run `npm run build`, then in Figma use Plugins → Development → Import plugin from manifest.
3. **Test in Figma** before submitting (reviewers reject plugins that crash or have obvious bugs):
   - [ ] Empty selection: the panel shows the empty state and Export is disabled.
   - [ ] 1 frame, and 5+ frames on a multi-page file: pages are listed in canvas order, and drag and Alt+↑/↓ reorder them.
   - [ ] JPEG and PNG at 1×, 2× and 3×: the PDF opens in Acrobat, Preview and Chrome, and the text is selectable and searchable.
   - [ ] Text in each bundled family (Inter, Roboto, Open Sans, Montserrat, Be Vietnam Pro, Playfair Display, Lora, Roboto Mono), in English and Vietnamese: it is selectable and matches the design.
   - [ ] A downloadable font (Poppins, Nunito, Roboto Light): Export shows "Loading fonts…", then the text is selectable in the PDF.
   - [ ] The same file with Wi-Fi off after a restart: the downloaded font still works. A new, never-downloaded font shows the offline warning and stays visible.
   - [ ] A font that can't be downloaded (SF Pro), or a missing weight (Lato Medium): the warning names it, and that text stays visible in the PDF.
   - [ ] Vietnamese text in Poppins (no Vietnamese subset): the warning says so, and the text stays visible.
   - [ ] Inter text with a gradient fill and with a drop shadow: both look as designed in the PDF (not black), and the warning counts them.
   - [ ] Letter-spaced Inter text lines up with the design.
   - [ ] Close the plugin during "Rendering page…": all text in the file is visible again. Reopen the plugin to confirm.
   - [ ] Light and dark Figma themes.
   - [ ] A component and an instance as pages.
   - [ ] A very tall frame (e.g. 1440 × 8000) at 3×: it exports, or shows a readable error.
4. **Make the listing assets.** The publish dialog shows the exact sizes it currently needs, typically a square icon and a cover image. The icon artwork is `assets/icon.png`: export it at the icon size the dialog asks for, and reuse it on the cover. Add screenshots of the panel and of a PDF with selected text.
5. **Fill in the security disclosure form** (encouraged by Figma). Answers: network requests only to api.fontsource.org and cdn.jsdelivr.net to download open-source fonts; the requests carry only the font family name, never file content or user data; no account needed; stored data is the panel settings and cached fonts in Figma's client storage, plus a short recovery note on the open file while an export is running.
6. **Add a support contact** (an email or a page with usage docs). The guidelines ask the listing to link to setup and usage documentation, so the README can serve as that page.

## Draft listing copy

**Name:** Featherweight PDF

**Tagline:** Lightweight PDF export, with real selectable text.

**Description:**

Export selected frames as one PDF that stays small and keeps its text real: selectable, searchable and readable by applicant tracking systems.

Each page is an image of your frame with the text taken out, and the text is drawn back on top as real text using bundled fonts. That keeps the file small without turning text into outlines.

- One page per frame, component or instance, ordered by their position on the canvas. Drag to reorder.
- JPEG or PNG backgrounds with adjustable quality and 1×, 2× or 3× resolution.
- Links, underline, strikethrough, lists, letter spacing and Vietnamese text are kept.
- Shows the final file size after every export.

Inter, Roboto, Open Sans, Montserrat, Be Vietnam Pro, Playfair Display, Lora and Roboto Mono are built in and work offline, Vietnamese included. Other open-source fonts, such as Poppins, Lato or Nunito, download automatically the first time you need them. Paid or system fonts, gradient text and text with shadows stay in the image, and the plugin tells you which layers are affected before you export. No account needed.

## Known limits worth stating in the listing

- Bundled fonts work offline; other open-source fonts need a connection the first time. Paid or system fonts (SF Pro, Helvetica, Avenir…) can't be downloaded and stay in the image.
- Only Latin and Vietnamese characters are covered. Other scripts (CJK, Arabic, Cyrillic, Greek) show in the image but can't be selected.
- Text with gradient or image fills, or with effects such as shadows, stays in the image so it looks exactly as designed, but it can't be selected. The panel counts these layers in its warning.
