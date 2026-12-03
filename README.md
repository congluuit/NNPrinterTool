# NNPrinterTool

NNPrinterTool lists installed print queues and connected USB printers on Windows and macOS. The app opens in Vietnamese on first launch and saves the selected language locally.

## Run locally

Install Rust, Node.js, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system, then run:

```sh
npm ci
npm run tauri dev
```

To build a desktop bundle with the Office converter, run these commands on the target operating system:

```sh
npm run prepare:office
npm run tauri build -- --config src-tauri/office.generated.json
```

The release workflow stages the pinned LibreOffice version for each architecture and verifies the upstream package digest. Keep the converter version in `tools/stage-office.mjs`, `src-tauri/src/office.rs` and `src-tauri/office-notice.txt` in sync when updating it.

## Quick Print

Select or drop one or more documents into the window. Quick Print accepts Word (`.doc`, `.docx`), Excel (`.xls`, `.xlsx`), PowerPoint (`.ppt`, `.pptx`), PDF, UTF-8 text, JPEG, PNG, WebP, and BMP. Each file is limited to 96 MB or 150 pages.

Reorder the files with the arrows or by dragging them, and select a file to preview it or adjust its page selection. Quick Print submits separate jobs to the same printer in the displayed order. Failed files can be retried individually within the current batch.

The full installer bundles the Office converter. On the first Office file, NNPrinterTool extracts the converter to its app data directory. It then converts documents locally with a temporary profile. Excel uses the workbook's print areas and pagination. Fonts and advanced layouts can render differently from Microsoft Office. Development builds can use an existing LibreOffice installation or an absolute `soffice` path set in `NNPRINTERTOOL_LIBREOFFICE`.

Pick a printer and adjust the page range, copies, color, paper, orientation, scaling, margins, and pages per side. The preview updates when the layout changes. The app enables two-sided printing by default when the selected queue reports support, and offers trays and print quality when the driver lists them. The installed list can also be filtered by color capability.

Expand **Printer presets** to save a named combination of paper size, color, duplex, tray, and pages per side for the selected printer. Set one saved preset as that printer’s default to apply it when selecting the printer. You can adjust any setting before submitting. Presets are stored locally. If a driver change makes a saved option unavailable, Quick Print identifies the affected setting before submitting the job.

Document mode starts in black and white. For an image on a color printer, switch to Photo to print in color, fit the entire image or fill the printable area, and optionally show the file's modification date. Photo mode starts single-sided. A4 is preferred when the selected queue supports it. The paper preview shows source-page numbers and the front or back of each sheet.

Use **Settings** to change language, configure printer alerts, or check for signed app updates. Automatic checks run at startup and every four hours when enabled on a build with an update channel.

## Manage printers

The app refreshes every five seconds while its window is visible. Use **Làm mới** or **Refresh** to scan on demand. USB detection uses printer-class metadata and the Windows USB printing driver as a fallback. Some vendor-specific devices may expose too little information to be identified as printers.

Select **Tìm máy in** or **Find printers** to browse IPP and AirPrint services on the local network. Select a result to open the system printer settings, inspect its host and queue, or copy its IPP address for manual setup. The search looks for advertised Bonjour services, so older printers that only expose raw TCP printing may need to be added by address in system settings.

Select **Thiết lập** or **Set up** beside a USB printer to open the system's **Printers & Scanners** settings. After trying to add the printer, check the installed list or open the manufacturer's driver support page. The app links directly to recognized models and opens an official model search for other recognized manufacturers. The manufacturer page provides any compatible driver packages for your operating system.

Select **Quản lý** or **Manage** beside an installed printer to rename it or make it your default. Windows can request administrator approval to rename a local queue. macOS changes the printer's display name while keeping its queue ID, and may require printer-administration permission. On both systems, the default selection applies to the current user.

From the same dialog, select **In trang thử** or **Print test page** to send one test page to the selected queue. Windows requests its system test page. macOS prints the included text, line, and color samples. The app confirms that the job was submitted to the queue.

Expand **Hàng đợi in** or **Print queue** to inspect active jobs, release a held job, or confirm cancellation of a selected job. macOS displays the current user's active jobs. Windows shows jobs visible to the current user, and the spooler controls permission to change them.

To regenerate the platform icons from the printer artwork, run `npm run tauri icon -- app-icon.png`.

Printer issues reported by Winspool or CUPS appear in the installed list. Open **Quản lý** or **Manage** to see suggested fixes, copy issue details, or search Google in the selected app language. The search includes the model or driver reported by the OS when available. Printers and drivers vary in how much status information they report.

Enable **Thông báo lỗi máy in** or **Printer issue notifications** to check printer status every 15 seconds while NNPrinterTool is running, including when minimized. The app records the initial status and notifies you about newly reported issues. Desktop notification settings control whether an alert is displayed. Windows desktop alerts use the installed application.

## GitHub Releases and updates

The **Desktop checks** workflow compiles the app and runs Rust tests and Clippy on Windows x64, Apple Silicon, and Intel macOS. It runs on branch pushes and pull requests using the lockfiles and requires no signing credentials.

The desktop release workflow builds Windows x64 and both Apple Silicon and Intel macOS bundles. It publishes a stable release once all three signed update artifacts are present. Builds made by the workflow check for updates when the app opens and every four hours while it runs. Installation starts when the user selects **Cập nhật và khởi động lại** or **Update and restart**.

Use a public GitHub repository for the release endpoint. Generate an updater key pair with the Tauri signer, put the public key in the repository variable `TAURI_UPDATE_PUBLIC_KEY`, and store the private key and its password in `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. Keep a backup of the signing key for future releases. Configure the macOS Developer ID certificate and notarization secrets listed in the workflow. The updater signature verifies the downloaded artifact and its declared version. Windows Authenticode signing can be configured separately for public distribution.

For each release, update the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `package.json`, refresh the lockfiles, and push the matching `vX.Y.Z` tag. Development builds omit the release endpoint.

## Test with real printers

Run these checks on Windows x64 and on Apple Silicon and Intel Macs. Use a spare print queue for rename and cancellation tests.

| Scenario | Confirm |
| --- | --- |
| USB setup | Plug in a printer with no installed queue. Confirm it appears under connected USB printers. Try the built-in setup and refresh the list. If setup fails, open the official driver page and verify the model and operating system before installing. |
| Manage a queue | Rename the queue with Vietnamese characters, set it as default, and verify both changes in system settings. Confirm the test page prints. Hold a job in system settings, then resume it in the app. Check that canceling a separate job removes it from the queue. |
| Diagnose an issue | Produce a recoverable fault such as an empty paper tray. Check the diagnosis in the app and confirm that the search includes the model and uses the selected language. With notifications enabled, verify that the first fault shows one alert when the window is minimized and that a new fault can alert after recovery. |
| Network discovery | Advertise an IPP or AirPrint queue on the same network. Confirm that the app lists the correct host and queue path and that the copied address works in the system's Add Printer dialog. |
| Language and updates | Start with fresh app data and confirm Vietnamese is selected. Switch to English and reopen the app. After installing a signed release, publish a newer signed release and confirm that the app offers the update, restarts into the new version, and keeps the selected language. |

