# NNPrinterTool

> Quản lý máy in USB và máy in mạng, xem trước và in tài liệu Office, PDF hoặc ảnh trên Windows và macOS.

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](#công-nghệ) [![Rust](https://img.shields.io/badge/Backend-Rust-934B34?logo=rust&logoColor=white)](#công-nghệ) [![TypeScript](https://img.shields.io/badge/Frontend-TypeScript-3178C6?logo=typescript&logoColor=white)](#công-nghệ)

[![Tải bộ cài](https://img.shields.io/badge/T%E1%BA%A3i%20b%E1%BB%99%20c%C3%A0i-GitHub%20Releases-176554?style=for-the-badge&logo=github)](https://github.com/congluuit/NNPrinterTool/releases/latest)

[Hướng dẫn cài đặt](#tải-và-cài-đặt) · [English](#english) · [Changelog](CHANGELOG.md)

---

<p align="center">
  <img src="docs/screenshots/dashboard-vi.png" width="900" alt="Trang chính NNPrinterTool bằng tiếng Việt với danh sách máy in, hàng đợi và In nhanh">
</p>

<p align="center">
  <a href="https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_windows-x64.exe"><img src="https://img.shields.io/badge/Windows%20x64-T%E1%BA%A3i-176554?style=for-the-badge" alt="Tải Windows x64"></a>
  <a href="https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-arm64.dmg"><img src="https://img.shields.io/badge/Mac%20Apple%20Silicon-T%E1%BA%A3i-176554?style=for-the-badge" alt="Tải Mac Apple Silicon"></a>
  <a href="https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-x64.dmg"><img src="https://img.shields.io/badge/Mac%20Intel-T%E1%BA%A3i-176554?style=for-the-badge" alt="Tải Mac Intel"></a>
</p>

<p align="center">
  <a href="#in-nhanh">Xem giao diện In nhanh</a> · <a href="#tải-và-cài-đặt">Chọn bộ cài cho máy của bạn</a>
</p>

---

## Tiếng Việt

NNPrinterTool là ứng dụng desktop quản lý máy in và in nhanh trên Windows và macOS. Bạn có thể tìm máy in USB hoặc máy in mạng, quản lý hàng đợi và kéo thả tài liệu Office, PDF hoặc ảnh để xem trước và in. Tiếng Việt là ngôn ngữ mặc định. Bạn có thể chuyển sang tiếng Anh trong **Cài đặt**.

### Tải và cài đặt

**[Mở trang tải bản mới nhất](https://github.com/congluuit/NNPrinterTool/releases/latest)**, kéo xuống mục **Assets** và chọn tệp bên dưới. Các nút tải trực tiếp trỏ tới bản 0.1.0.

| Máy tính | Bộ cài trên GitHub Releases |
| --- | --- |
| Windows 64-bit (x64) | [Tải / Download .exe](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_windows-x64.exe) |
| Mac dùng Apple Silicon (M-series) | [Tải / Download .dmg](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-arm64.dmg) |
| Mac dùng Intel | [Tải / Download .dmg](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-x64.dmg) |

Mở bộ cài trên Windows. Trên Mac, mở DMG rồi kéo NNPrinterTool vào **Applications**. Bộ cài đầy đủ đã có LibreOffice để chuyển đổi tài liệu ngay trên máy. Với bản macOS ký ad hoc, Gatekeeper có thể yêu cầu bạn xác nhận mở ứng dụng trong **Cài đặt hệ thống > Quyền riêng tư & Bảo mật**. [Hướng dẫn của Apple](https://support.apple.com/en-us/102445)

### Kết nối và quản lý máy in

1. Cắm cáp USB hoặc USB-C rồi mở **Máy in kết nối qua USB**. Bấm **Thiết lập** để thử cài máy bằng công cụ sẵn có của hệ điều hành.
2. Nếu vẫn thiếu trình điều khiển, mở trang hỗ trợ chính thức từ ứng dụng. Với model nhận diện được, app mở trang của model đó. Với hãng nhận diện được, app mở trang tra cứu của hãng.
3. Với máy in mạng, bấm **Tìm máy in** để tìm máy quảng bá IPP hoặc AirPrint trên cùng mạng. Bạn có thể xem hoặc sao chép địa chỉ IPP và mở cài đặt hệ thống để thêm máy.
4. Vào **Quản lý** để đổi tên, đặt máy in mặc định cho tài khoản hiện tại hoặc in trang thử. Hệ điều hành có thể yêu cầu quyền quản trị. Trên macOS, thao tác đổi tên giữ nguyên ID hàng đợi.

Danh sách hỗ trợ lọc máy **In màu**, **Đen trắng** và **Chưa rõ**. Nếu driver không báo khả năng in màu, bạn có thể tự chọn trong **Quản lý**. Máy đã ghim nằm đầu danh sách theo thứ tự kéo thả đã lưu. Với máy chưa ghim, trang chính ưu tiên kết nối trực tiếp rồi đến máy mạng đang kết nối. In nhanh ưu tiên máy dùng gần đây trong nhóm chưa ghim. Các máy in ảo Windows như Fax, Print to PDF, XPS và OneNote mặc định được ẩn, và nằm cuối danh sách khi bật hiện.

| Biểu tượng | Trạng thái |
| --- | --- |
| ✓ Xanh | Đang kết nối |
| × Đỏ | Ngoại tuyến |
| ▶ Vàng | Đang in |

### In nhanh

![Hộp thoại In nhanh của NNPrinterTool với bản xem trước và cài đặt in](docs/screenshots/quick-print-vi.png)

1. Bấm **Chọn tài liệu** hoặc kéo thả các tệp vào cửa sổ. Chọn máy in và kéo thả các tệp để đổi thứ tự.
2. Chọn tệp cần xem. Dùng nút chuyển mặt và phóng to, thu nhỏ để kiểm tra vùng in, khổ giấy, trang nguồn và mặt trước hoặc sau.
3. Chọn **Gửi lệnh in**. Mỗi tệp trở thành một lệnh in riêng theo thứ tự hiển thị. Nếu một tệp lỗi, bạn có thể thử gửi lại tệp đó.

| Loại tệp | Định dạng |
| --- | --- |
| Văn phòng | Word `.doc`, `.docx`, Excel `.xls`, `.xlsx`, PowerPoint `.ppt`, `.pptx` |
| Tài liệu | `.pdf`, `.txt` (UTF-8) |
| Ảnh | JPEG, PNG, WebP, BMP |

Giới hạn mỗi tệp là **96 MiB** và **150 trang**. App khởi tạo LibreOffice ngầm lúc mở. Nếu bạn thả tài liệu Office ngay, app ưu tiên tệp đó. Tài liệu Office được chuyển đổi cục bộ để xem trước và in. Excel dùng vùng in và cách phân trang của bảng tính. Phông chữ, vị trí ngắt trang và bố cục phức tạp có thể khác Microsoft Office.

- **Trang in**: in toàn bộ, trang chẵn, trang lẻ hoặc nhập số trang. Dùng `1,3,4` để chọn riêng ba trang và `1-4` để in từ trang 1 đến trang 4.
- **Cài đặt in**: số bản, sắp theo bộ, thứ tự đảo ngược, khổ giấy, hướng giấy, lề, tỉ lệ và số trang trên mỗi mặt giấy. App ưu tiên A4 nếu driver hỗ trợ. In hai mặt được chọn mặc định nếu máy hỗ trợ. Khay giấy, loại giấy và chất lượng phụ thuộc thông tin driver cung cấp.
- **Tài liệu và ảnh**: tài liệu mặc định in đen trắng. Với ảnh trên máy in màu, chế độ **In ảnh** mặc định in một mặt. Bạn có thể chọn vừa ảnh hoặc phủ vùng in, chọn loại giấy nếu có và in ngày sửa tệp lên ảnh.
- **Mẫu theo máy in**: lưu nhiều mẫu gồm khổ giấy, màu, hai mặt, khay và số trang mỗi mặt. Mẫu mặc định tự áp cho danh sách tệp khi chọn máy. Bạn vẫn sửa được cài đặt trước khi in.

### Hàng đợi, lỗi và cập nhật

- **Hàng đợi in** trên trang chính theo dõi nhiều máy cùng lúc, đếm lệnh đang in và đang chờ. Bạn có thể hủy lệnh đang hoạt động hoặc tiếp tục lệnh đang tạm giữ nếu hệ thống cho phép.
- **Lỗi và cách xử lý** xuất hiện khi máy báo lỗi cần xử lý, ví dụ kẹt giấy hoặc hết giấy. Trong **Quản lý**, bạn có thể sao chép chi tiết hoặc tìm lỗi trên Google bằng trình duyệt mặc định. App dùng model hoặc driver hệ điều hành báo và cho phép chỉnh model dùng để tìm kiếm.
- **Thông báo lỗi máy in** mặc định bật. App kiểm tra trong lúc đang chạy, kể cả khi thu nhỏ. Hệ điều hành quyết định việc hiển thị thông báo desktop.
- **Tự kiểm tra cập nhật** có thể bật hoặc tắt trong **Cài đặt**. Bản phát hành có kênh cập nhật GitHub kiểm tra lúc mở và mỗi bốn giờ khi bật. App kiểm tra chữ ký bản cập nhật và cài khi bạn chọn **Cập nhật và khởi động lại**.

### Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| Framework desktop | Tauri 2 tạo cửa sổ ứng dụng, kết nối giao diện WebView với backend và đóng gói bộ cài |
| Ngôn ngữ backend | Rust xử lý phát hiện và quản lý máy in, hàng đợi, lệnh in và gọi bộ chuyển đổi Office |
| Giao diện | TypeScript, HTML và CSS, đóng gói bằng Vite |
| Tích hợp máy in | Winspool trên Windows, CUPS và PrintCore trên macOS, nusb cho USB, mDNS/DNS-SD để tìm máy IPP và AirPrint |
| Xem trước | PDF.js dựng các trang trên canvas. LibreOffice chạy ngầm để chuyển tệp Office sang PDF ngay trên máy |
| Phát hành | GitHub Actions tạo bộ cài NSIS và DMG. Tauri Updater xác minh chữ ký của gói cập nhật |

### Chạy từ mã nguồn

Cài Rust stable, Node.js 24 và các công cụ build của hệ điều hành. Windows dùng MSVC và WebView2. macOS dùng Xcode Command Line Tools. [Điều kiện cài đặt Tauri](https://v2.tauri.app/start/prerequisites/)

```sh
npm ci
npm run tauri dev
```

Chạy các lệnh sau trên hệ điều hành đích để tạo bộ cài có LibreOffice:

```sh
npm run prepare:office
npm run tauri build -- --config src-tauri/office.generated.json -- --locked
```

Bản dev có thể dùng LibreOffice đã cài hoặc đường dẫn tuyệt đối tới `soffice` qua `NNPRINTERTOOL_LIBREOFFICE`. Cấu hình build tại máy mặc định không có kênh cập nhật GitHub. Frontend TypeScript/Vite nằm ở `src/`. Rust, Tauri, Winspool và CUPS nằm ở `src-tauri/`. Script đóng gói Office nằm ở `tools/stage-office.mjs`.

### Kiểm tra và phát hành

```sh
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

GitHub Actions kiểm tra Windows x64, macOS Apple Silicon và macOS Intel. Khi phát hành, cập nhật phiên bản trong `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` và các lockfile. Thêm mục `## vX.Y.Z` vào changelog rồi push tag trùng phiên bản. Workflow chỉ công bố khi có đủ bộ cài, gói cập nhật và chữ ký cho cả ba kiến trúc. [Cấu hình workflow](.github/workflows/release.yml)

LibreOffice được phân phối kèm theo giấy phép từ The Document Foundation. [Thông tin giấy phép và mã nguồn LibreOffice](src-tauri/office-notice.txt)

## English

NNPrinterTool is a desktop app for managing printers and printing documents on Windows and macOS. It discovers USB and network printers, manages print jobs, and previews Office files, PDFs, and images before printing. It opens in Vietnamese and saves your language choice in **Settings**.

### Download and install

**[Open the latest release](https://github.com/congluuit/NNPrinterTool/releases/latest)**, scroll to **Assets**, and choose the installer below. The direct links point to version 0.1.0.

| Computer | Installer in GitHub Releases |
| --- | --- |
| 64-bit Windows (x64) | [Tải / Download .exe](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_windows-x64.exe) |
| Apple Silicon Mac (M-series) | [Tải / Download .dmg](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-arm64.dmg) |
| Intel Mac | [Tải / Download .dmg](https://github.com/congluuit/NNPrinterTool/releases/download/v0.1.0/NNPrinterTool_v0.1.0_macos-x64.dmg) |

Run the installer on Windows. On Mac, open the DMG and drag NNPrinterTool to **Applications**. The installer includes LibreOffice for local Office conversion. If you download an ad-hoc-signed macOS build, Gatekeeper may ask you to approve it in **System Settings > Privacy & Security**. [Apple’s instructions](https://support.apple.com/en-us/102445)

### Connect and manage printers

- Plug in a USB or USB-C printer, then choose **Set up** to open the operating system’s printer setup. If you still need a driver, open the recognized model’s official support page or the manufacturer’s search page from the app.
- Use **Find printers** to discover advertised IPP and AirPrint queues on your local network. Inspect the queue, copy its IPP address or open system printer settings to add it.
- Use **Manage** to rename a printer, set the current user’s default printer, or print a test page. Some changes require administrator permissions. On macOS, renaming preserves the queue ID.
- Filter by color, monochrome or unknown capability. Set the capability yourself if the driver does not report it. Green ✓ means connected, red × means offline and yellow ▶ means printing.
- Pin printers and drag to save their order. The installed list prioritizes connected direct printers ahead of network printers for unpinned queues. Quick Print uses recent usage for unpinned printers. Windows virtual queues such as Fax, Print to PDF, XPS and OneNote are hidden by default and appear last when shown.

### Quick Print

Select or drop one or more documents, pick a printer and drag to reorder the files. Select a file to preview it. Use zoom and page navigation to check the paper size, printable area, source page numbers and sheet faces. Quick Print submits separate jobs in the displayed order and lets you retry individual failures.

Quick Print accepts PDF, UTF-8 text, JPEG, PNG, WebP, BMP, Word (`.doc`, `.docx`), Excel (`.xls`, `.xlsx`) and PowerPoint (`.ppt`, `.pptx`). Each file is limited to **96 MiB** and **150 pages**. NNPrinterTool warms up LibreOffice in the background and prioritizes Office files you drop during startup. Conversion stays on your computer. Excel uses the workbook’s print areas and pagination. Fonts, page breaks and complex layouts can differ from Microsoft Office.

- Print all pages, odd pages, even pages or a custom selection. Enter `1,3,4` for individual pages or `1-4` for a range.
- Set copies, collation, reverse order, paper, orientation, scaling, margins and pages per side. A4 is preferred when available. Duplex defaults on when supported. Trays, media types and quality options depend on the driver.
- Document mode starts in black and white. On a color printer, Photo mode starts single-sided and offers fit or fill, media selection when available, and a file modification date stamp.
- Save named presets per printer for paper size, color, duplex, tray and pages per side. Selecting a printer applies its default preset to the file list. You can adjust the resulting settings before printing.

### Queues, diagnostics and updates

The home page shows active and waiting jobs across printers. Cancel or resume jobs when the operating system allows it. The troubleshooting section appears for actionable issues such as paper jams or an empty tray. Copy the details or search Google with the printer model in your default browser. Printer issue notifications are on by default and can run while the window is minimized.

On signed GitHub release builds, **Settings** lets you turn automatic update checks on or off, check manually, or install an available update and restart. With automatic checks enabled, the app checks on launch and every four hours.

### Technology stack

| Layer | Technology |
| --- | --- |
| Desktop framework | Tauri 2 creates the app window, connects the WebView UI to the backend, and builds installers |
| Backend language | Rust handles printer discovery and management, print queues, print submission, and calls to the Office converter |
| Frontend | TypeScript, HTML and CSS, built with Vite |
| Printer integration | Winspool on Windows, CUPS and PrintCore on macOS, nusb for USB, and mDNS/DNS-SD for IPP and AirPrint discovery |
| Preview | PDF.js renders pages to canvas. Bundled headless LibreOffice converts Office files to PDF locally |
| Delivery | GitHub Actions builds NSIS and DMG installers. Tauri Updater verifies update package signatures |

### Build from source

Install Rust stable, Node.js 24 and the platform build tools. Windows uses MSVC and WebView2. macOS uses Xcode Command Line Tools. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```sh
npm ci
npm run tauri dev
```

To create installers with LibreOffice on the target operating system:

```sh
npm run prepare:office
npm run tauri build -- --config src-tauri/office.generated.json -- --locked
```

Stage and bundle Office on the target operating system. Development builds can use an installed LibreOffice or an absolute `NNPRINTERTOOL_LIBREOFFICE` path to `soffice`. Local builds use no GitHub update channel by default. The TypeScript/Vite frontend is in `src/`, and the Rust/Tauri app and printer integrations are in `src-tauri/`.

GitHub Actions checks Windows x64 and both Mac architectures. To release, update the version fields and lockfiles, add a matching `## vX.Y.Z` changelog section, and push that tag. The repository needs the `TAURI_UPDATE_PUBLIC_KEY` variable and the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. Keep the updater key and password for later releases. Set `APPLE_NOTARIZE=true` and the Apple secrets listed in the workflow for Developer ID signing and notarization. Otherwise the Mac builds use ad-hoc signing. [Release workflow](.github/workflows/release.yml)

LibreOffice is bundled under its upstream licenses. [LibreOffice license and source information](src-tauri/office-notice.txt)
