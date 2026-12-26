# MRIDHA GROUP Digital Employee ID System

Static site for GitHub Pages: employee directory, verified public profiles, automatic printable ID cards (55 × 85 mm) and an admin dashboard that writes to GitHub.

## URLs (after publishing)
- Directory: https://sifatshoeb360.github.io/micid27/
- Admin: https://sifatshoeb360.github.io/micid27/admin.html
- Sample profile: https://sifatshoeb360.github.io/micid27/?id=EMP000080
- Sample card: https://sifatshoeb360.github.io/micid27/card.html?id=EMP000080

## Set up GitHub Pages
1. Create the repository `micid27` under `sifatshoeb360`.
2. Upload everything in this folder to the repository root (keep the folder structure).
3. Settings → Pages → Deploy from a branch → your default branch, folder `/ (root)`.
4. Wait a minute, then open the directory URL.

## Fine-grained token for Admin
GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate.
- Repository access: **Only select repositories** → `micid27`
- Permissions: **Contents: Read and write**, **Metadata: Read-only**
- Paste the token on the Admin page. It is kept only in that browser (localStorage); use **Logout** to remove it. Never put it in source files.

## How it works
- `data.json` is the database. Only `id` is required; every other field is optional and hidden when empty.
- Photos are stored exactly as uploaded, without cropping (only the size is limited to 1600 px on the longest side, saved as JPG). The card page fits each photo into its frame automatically.
- The profile URL depends only on the Employee ID, so edits never change it. The QR code contains only that URL (error correction L). The barcode is Code 128 of the Employee ID.
- Employee phone and email appear on the online profile only. The card always shows the fixed company contact details.
- Every save re-reads `data.json` and its SHA first, then commits. Old versions stay in Git history (restore from the commit list on GitHub). Admin also has Export and Import.
- Deleting an employee removes only the `data.json` record; the photo and signature files stay in the repository.

## Printing the card
Open `card.html?id=…` → **Download / Print PDF** → destination “Save as PDF” → Margins: None, Scale: 100%, Headers and footers: off, Background graphics: on. Result: 2 pages (front, back), each 55 × 85 mm. Tick “2 mm bleed” for 59 × 89 mm pages with the same trim.
Browser PDFs are sRGB. They are not CMYK or PDF/X; a print shop that needs CMYK must convert in prepress.

## Bulk import from Excel
Admin → **Bulk import (Excel)**.
1. **Download Excel template** and fill one row per employee (Employee ID and Full Name are required).
2. Choose the Excel file. Photos and signatures are optional here.
3. Optional: choose photo files and signature files. Name each file by Employee ID: `EMP000123.jpg` (photo) and `EMP000123.png` (signature). Files that do not match an ID are reported.
4. Choose what happens when an ID already exists: **Skip** keeps the record, **Update** overwrites the fields you filled in (blank cells keep the old value).
5. **Preview** shows every row with its result. Rows with errors are not imported. **Import** saves everything in one Git commit, so nothing is half-saved.

Photos can be added later: leave the Excel file empty, select only the image files, press Preview, then Import. Images attach only to employees that already exist.
Large batches with many photos take a while, because each image is uploaded in turn. GitHub limits how many content changes can be made per minute, so for 100 or more photos, import in batches.

## All ID cards (grid, batch download)
Open `cards.html` (also linked from Admin → **All ID cards**). Every active employee is shown as a card preview. Inactive employees appear only when ticked.
- **Download PDF** on a card: `EMPID_ID_CARD.pdf`, front on page 1, back on page 2.
- **Download selected (ZIP)** / **Download all shown (ZIP)**: one PDF per employee, named `EMPID_ID_CARD.pdf`, plus `svg/EMPID_ID_CARD_front.svg` and `_back.svg` when “Also vector SVG” is ticked.
- **Press version** (default on): exact 55 × 85 mm trim, 2 mm bleed, crop marks, 600 dpi. Turn it off for a plain 55 × 85 mm PDF.
- The PDF pages are high-resolution raster images of the card as drawn. The SVG files are vector; install the fonts in `assets/fonts/` before opening them in Illustrator or CorelDraw, so the text uses the same typefaces. Native `.ai` files cannot be written by a browser; open the PDF or SVG in Illustrator and save as `.ai` there.
- Each PDF is about 1.4 MB at press quality, so a ZIP of many cards is large.

## Save check
After every save the app reads the uploaded photo and signature back from GitHub and compares their checksums. The message tells you whether the photo and signature were uploaded or left unchanged. If GitHub still has an older file, you see an error and should save again.

## Print options (cards.html)
- **A4 print sheet (PDF):** 9 cards per A4 page at actual size (55 × 85 mm), with crop marks. Page 1 holds the fronts, page 2 the backs, then the next 9 cards follow. If some cards are ticked, only those are used; otherwise all shown cards.
- **CMYK colours:** tick before exporting. The file uses a basic RGB-to-CMYK conversion. For exact colours, the printer's ICC profile should be applied in their software.
- **Press version / ZIP:** unchanged; CMYK can be combined with them.

## Card text and links
- Designation, blood group, employee ID, signature labels and the back text are black. Name, icons and the Valid Till banner keep their colours.
- The scanned QR link (`?id=…`) opens one employee's profile only; there is no "All employees" button on that page.
- Valid Till is picked from a calendar in Admin and stored as dd/mm/yyyy.

## Vendored libraries and fonts
`assets/vendor/qrcode.js` (qrcode-generator), `assets/vendor/JsBarcode.all.min.js`, `assets/vendor/xlsx.full.min.js` (SheetJS 0.18.5, Apache-2.0, see `xlsx-LICENSE.txt`), `assets/vendor/pdf-lib.min.js` (MIT), `assets/vendor/jszip.min.js` (MIT, dual license), and WOFF2 fonts in `assets/fonts/` (DM Sans, Caladea, League Spartan; all open fonts under the SIL OFL).

## Updating the site later (keeps your employee data)
Use `micid27-update.zip`. It has only the code (HTML, JS, fonts, vendor libraries, logo, authorized signature) and does NOT contain `data.json`, `photos/` or `signatures/`, so uploading it cannot overwrite your employees. Use `micid27-first-install.zip` only for a brand-new repository.
