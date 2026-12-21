<p align="center">
  <img src="assets/icon.jpg" alt="Featherweight PDF icon: a blue feather" width="160">
</p>

<h1 align="center">Featherweight PDF</h1>

<p align="center"><strong>Small PDF exports from Figma, with real selectable text.</strong></p>

<p align="center"><a href="https://www.figma.com/community/plugin/1712134750597584046/featherweight-pdf">Get it on Figma Community</a></p>

🇻🇳 Tiếng Việt | 🇬🇧 [English version below](#english) (bản tiếng Anh ở bên dưới)

---

## Tiếng Việt

Plugin Figma xuất các frame đã chọn thành **một file PDF nhỏ, với chữ thật có thể bôi đen, copy và tìm kiếm**. Cài trực tiếp từ [Figma Community](https://www.figma.com/community/plugin/1712134750597584046/featherweight-pdf).

### Vì sao mình làm plugin này

Xuất PDF mặc định của Figma thật sự quá điên rồ. Một thiết kế đơn giản vài trang, ít chữ, vẫn có thể ra file PDF **hơn 2MB**, vì font bị nhúng nguyên bộ và nhiều nội dung bị xuất thành dữ liệu vector nặng. Gửi vài file như vậy qua email hoặc upload lên form giới hạn dung lượng là dính ngay. (Đó cũng là lý do tên cũ của plugin là "2MB PDF is madness".)

Cách né thường dùng là biến mọi thứ thành ảnh, nhưng khi đó chữ không còn bôi đen hay tìm kiếm được nữa, và hệ thống lọc CV (ATS) cũng không đọc được.

Plugin này đi đường giữa:

- Mỗi trang là một **ảnh nền** (JPEG hoặc PNG) của frame, đã ẩn phần chữ.
- Một **lớp chữ thật** được vẽ đè lên trên, nên vẫn chọn, copy và tìm kiếm được.
- Font được **subset**: chỉ nhúng những ký tự bạn thực sự dùng, khoảng 5–15KB mỗi độ đậm thay vì vài trăm KB.

Kết quả: file PDF nhẹ hơn nhiều mà chữ vẫn là chữ.

### Có gì mới trong v1.2.0

- Chữ xoay hoặc lật, chữ có viền, chữ bị cắt bằng dấu "…", chữ trong nhóm bị mask hoặc blend, chữ tràn khỏi frame cha có cắt nội dung, cùng chữ có giãn dòng hỗn hợp hoặc thụt đầu dòng được giữ trong ảnh nền, nên hiển thị đúng như thiết kế.
- Độ mờ (opacity) của nhóm cha được áp dụng cho lớp chữ thật.
- Hỗ trợ khoảng cách giữa các đoạn (paragraph spacing).
- Sửa chế độ Title Case cho chữ có dấu tiếng Việt và từ bị chia thành nhiều kiểu chữ.
- Từ dài hơn khung chữ được ngắt ở mép khung giống Figma.
- Tải font có giới hạn thời gian cả khi đang nhận dữ liệu, không còn treo ở "Loading fonts…".
- Icon và ảnh bìa mới.

### Có gì mới trong v1.1.0

- Tên mới: **Featherweight PDF** (trước đây là "2MB PDF is madness").
- Giao diện mới theo phong cách Figma UI3, có giao diện sáng và tối.
- Danh sách trang: kéo thả để đổi thứ tự.
- Chọn ảnh nền JPEG hoặc PNG, chỉnh chất lượng và độ phân giải.
- Đặt tên file, xem dung lượng file sau khi export.
- 8 bộ font phổ biến có sẵn, đều hỗ trợ tiếng Việt và dùng được khi offline. Font mã nguồn mở khác được tải tự động khi cần.
- Giữ khoảng cách chữ (letter spacing); chữ gradient hoặc có hiệu ứng vẫn hiển thị đúng như thiết kế.

### Cài đặt

Cách nhanh nhất là cài từ [Figma Community](https://www.figma.com/community/plugin/1712134750597584046/featherweight-pdf) rồi chạy từ **Menu > Plugins**. Nếu muốn dùng bản release, bạn cần **Figma desktop app** để import plugin từ file manifest.

1. Vào [bản release mới nhất](https://github.com/duckytheworrier/featherweight-pdf/releases/latest) và tải file `.zip`.
2. Giải nén vào một thư mục cố định. Figma đọc plugin từ thư mục này nên đừng xóa nó sau đó. Bạn sẽ thấy `manifest.json` và thư mục `dist`.
3. Mở Figma desktop app và mở một file thiết kế bất kỳ.
4. Vào **Menu > Plugins > Development > Import plugin from manifest...**
5. Chọn file `manifest.json` vừa giải nén.

Chạy plugin tại **Menu > Plugins > Development > Featherweight PDF**.

### Sử dụng

1. Chọn một hoặc nhiều frame (component và instance cũng được). Mỗi frame là một trang.
2. Chạy plugin. Danh sách **Pages** hiện các trang theo vị trí trên canvas, từ trên xuống dưới, trái sang phải. Kéo thả hoặc bấm Alt + ↑/↓ để đổi thứ tự; **Reset order** đưa về thứ tự ban đầu.
3. Chọn **ảnh nền**:
   - **JPEG**: nhỏ nhất với ảnh chụp và gradient. Chỉnh **Quality** để đổi giữa dung lượng và độ nét. Trang nào lưu PNG nhỏ hơn thì plugin tự giữ PNG.
   - **PNG**: không nén mất dữ liệu, sắc nét với giao diện phẳng.
   - **Resolution** 1×, 2× hoặc 3×.
4. Sửa **File name** nếu muốn (mặc định là tên trang đầu tiên).
5. Bấm **Export**. Plugin hiện tiến trình, rồi dung lượng file cuối cùng.

Nếu có layer chữ không thể thành chữ thật, plugin sẽ báo trước khi export (ví dụ: "2 layers in SF Pro are image-only"). Những layer đó vẫn hiển thị đúng như thiết kế, chỉ là không bôi đen được.

Nếu thiết kế dùng font chưa có sẵn trong plugin, nút Export sẽ hiện **Loading fonts…** trong lúc plugin tải font về (thường chỉ vài giây).

Các thiết lập ảnh nền được ghi nhớ cho lần sau.

### Font được hỗ trợ

**Có sẵn, dùng được cả khi offline.** Các font phổ biến sau được đóng gói trong plugin, đều có đủ bộ ký tự tiếng Việt:

| Nhóm | Font | Độ đậm |
|------|------|--------|
| Sans serif | Inter | Tất cả (100–900), có italic |
| Sans serif | Roboto, Open Sans, Montserrat, Be Vietnam Pro | Regular, Medium, SemiBold, Bold, có italic |
| Serif | Playfair Display, Lora | Regular, Medium, SemiBold, Bold, có italic |
| Monospace | Roboto Mono | Regular, Medium, SemiBold, Bold, có italic |

**Tải khi cần.** Font mã nguồn mở khác (gần như mọi font trên Google Fonts, ví dụ Poppins, Lato, DM Sans, Nunito) và các độ đậm khác (ví dụ Roboto Light) được tải tự động từ [Fontsource](https://fontsource.org) khi bạn chọn frame. Font đã tải được lưu lại (tối đa khoảng 4 MB), nên lần sau dùng được cả khi offline. Tiếng Việt dùng được nếu font đó có bộ ký tự tiếng Việt.

### Giới hạn

Những layer sau sẽ nằm trong ảnh nền: vẫn hiển thị đúng, nhưng không bôi đen hay tìm kiếm được.

- Font trả phí hoặc font hệ thống như SF Pro, Helvetica, Avenir (không có trên Fontsource).
- Font chưa có sẵn khi bạn đang offline và chưa từng tải về.
- Độ đậm mà font không có, ví dụ Lato Medium, và các kiểu độ rộng như Condensed hay Expanded.
- Chữ tiếng Việt trong font không có bộ ký tự tiếng Việt, ví dụ Poppins.
- Chữ có fill gradient hoặc hình ảnh, hoặc có effect như đổ bóng.
- Ký tự ngoài bảng chữ Latin và tiếng Việt: CJK, Ả Rập, Cyrillic, Hy Lạp, emoji, mũi tên.

### Quyền riêng tư

Mọi thứ chạy cục bộ trong Figma. Plugin chỉ kết nối mạng để tải font chưa có sẵn, từ `api.fontsource.org` và `cdn.jsdelivr.net`; yêu cầu chỉ chứa tên font, không gửi nội dung thiết kế hay dữ liệu nào của bạn. Không có mạng thì plugin vẫn chạy với font có sẵn và font đã tải trước đó.

### Phát triển

Build từ mã nguồn và thêm font mới: xem phần [Development](#development) bên dưới.

---

## English

A Figma plugin that exports selected frames as **one small PDF with real text you can select, copy and search**. Install it from [Figma Community](https://www.figma.com/community/plugin/1712134750597584046/featherweight-pdf).

### Why I made this

Figma's default PDF export is madness. A simple 2-page design with a bit of text can come out as a **2MB+ PDF**, because every font gets embedded in full and a lot of the content is exported as heavy vector data. Send a few of those by email or upload them to a form with a size limit, and you hit a wall. (That's why the plugin used to be called "2MB PDF is madness".)

The usual workaround is to flatten everything to images, but then the text can't be selected or searched, and applicant tracking systems can't read your resume.

This plugin takes the middle road:

- Each page is a **background image** (JPEG or PNG) of the frame with its text hidden.
- A **real text layer** is drawn on top, so you can still select, copy and search it.
- Fonts are **subset**: only the characters you use are embedded, roughly 5–15KB per weight instead of a few hundred KB.

Result: a much smaller PDF where text is still text.

### What's new in v1.2.0

- Text that the real text layer can't reproduce stays in the background image, so it looks exactly as designed: rotated or flipped text, outlined text, text truncated with an ellipsis, text under masked or blended parents, text overflowing a clipping parent, and text with mixed line heights or paragraph indents.
- Opacity of parent groups now carries over to the real text.
- Paragraph spacing is supported.
- Title Case now works for accented Vietnamese letters and for words split across styles.
- Words wider than their text box break at the box edge, like Figma.
- Font downloads now time out while the data is arriving too, so the panel can't hang on "Loading fonts…".
- New icon and cover image.

### What's new in v1.1.0

- New name: **Featherweight PDF** (formerly "2MB PDF is madness").
- A redesigned panel that matches Figma's UI3, in light and dark themes.
- Page list: drag to reorder.
- JPEG or PNG backgrounds, with quality and resolution controls.
- Set the file name and see the final file size after each export.
- 8 popular font families built in, all with Vietnamese, working offline. Other open-source fonts download automatically when needed.
- Letter spacing is kept; gradient text and text with effects still look exactly as designed.

### Install

The quickest way is to install it from [Figma Community](https://www.figma.com/community/plugin/1712134750597584046/featherweight-pdf) and run it from **Menu > Plugins**. To use a release build instead, you need the Figma **desktop app** to import a plugin from a manifest file.

1. Go to the [latest release](https://github.com/duckytheworrier/featherweight-pdf/releases/latest) and download the `.zip` file.
2. Unzip it somewhere permanent. Figma reads the plugin from this folder, so don't delete it afterwards. You should see `manifest.json` and a `dist` folder.
3. Open the Figma desktop app and open any design file.
4. Go to **Menu > Plugins > Development > Import plugin from manifest...**
5. Select the unzipped `manifest.json`.

Run it from **Menu > Plugins > Development > Featherweight PDF**.

### Use

1. Select one or more frames (components and instances work too). Each frame becomes one page.
2. Run the plugin. The **Pages** list shows them in canvas order: top to bottom, then left to right. Drag a page or press Alt + ↑/↓ to reorder; **Reset order** goes back to canvas order.
3. Choose the **background image**:
   - **JPEG**: smallest for photos and gradients. **Quality** trades size for sharpness. Any page that comes out smaller as PNG stays PNG.
   - **PNG**: lossless, and sharp for flat UI.
   - **Resolution**: 1×, 2× or 3×.
4. Edit the **File name** if you like (it defaults to the first page's name).
5. Click **Export**. The panel shows progress, then the final file size.

If some text layers can't become real text, the panel warns you before you export (for example "2 layers in SF Pro are image-only"). Those layers still look exactly as designed; they just can't be selected.

If your design uses a font that isn't bundled, the Export button shows **Loading fonts…** while the plugin downloads it (usually a few seconds).

Your background image settings are remembered for next time.

### Supported fonts

**Bundled, works offline.** These popular families ship with the plugin, all with Vietnamese:

| Category | Fonts | Weights |
|----------|-------|---------|
| Sans serif | Inter | All (100–900), with italics |
| Sans serif | Roboto, Open Sans, Montserrat, Be Vietnam Pro | Regular, Medium, SemiBold, Bold, with italics |
| Serif | Playfair Display, Lora | Regular, Medium, SemiBold, Bold, with italics |
| Monospace | Roboto Mono | Regular, Medium, SemiBold, Bold, with italics |

**Downloaded when needed.** Other open-source fonts (nearly everything on Google Fonts, such as Poppins, Lato, DM Sans or Nunito) and other weights (such as Roboto Light) are downloaded from [Fontsource](https://fontsource.org) when you select your frames. Downloaded fonts are kept (up to about 4 MB), so they work offline next time. Vietnamese works when the font has a Vietnamese character set.

### Limits

These layers stay in the background image. They still look right, but they can't be selected or searched:

- Paid or system fonts such as SF Pro, Helvetica or Avenir (they aren't on Fontsource).
- Fonts that aren't bundled, while you're offline and haven't downloaded them before.
- Weights a font doesn't have, such as Lato Medium, and width styles such as Condensed or Expanded.
- Vietnamese text in a font without a Vietnamese character set, such as Poppins.
- Text with a gradient or image fill, or with effects such as shadows.
- Characters outside Latin and Vietnamese: CJK, Arabic, Cyrillic, Greek, emoji and arrows.

### Privacy

Everything runs locally in Figma. The plugin only goes online to download fonts that aren't bundled, from `api.fontsource.org` and `cdn.jsdelivr.net`; those requests contain only the font name, never your design or any other data. Offline, it keeps working with the bundled fonts and any it downloaded before.

### Development

The project uses [pnpm](https://pnpm.io).

```powershell
pnpm install
```

```powershell
npm run build
```

Then import `manifest.json` into Figma as above. Use `npm run watch` while developing.

Fonts live in `fonts/<sans|serif|mono>/<family>/`, each with its license. They're copied from the `@fontsource/*` packages by a script that also generates the font catalogs in `src/fonts/`. To add a family:

1. Install it, e.g. `pnpm add -D @fontsource/nunito`. Only open-licensed fonts can be bundled.
2. Add it to `FAMILIES` in [scripts/sync-fonts.js](scripts/sync-fonts.js).
3. Run `npm run fonts`, then `npm run build`.

Each bundled weight adds about 25KB to the plugin (Latin and Vietnamese). Figma rejects plugins over 15 MB; the build is about 4.5 MB today. Prefer families with a Vietnamese subset, and leave the rest to on-demand downloads.

More docs:

- [HANDOFF.md](HANDOFF.md): architecture, the font pipeline and layout math.
- [PUBLISHING.md](PUBLISHING.md): the Figma Community checklist and listing copy.

### Licenses

Bundled fonts are under the SIL Open Font License 1.1; pdf-lib and fontkit are MIT. Downloaded fonts keep their own open licenses. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
