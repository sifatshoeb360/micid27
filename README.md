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
- Photos are saved to `photos/{ID}.jpg`, signatures to `signatures/{ID}.png`. Cards and PDFs are never stored; they are drawn in the browser from the data.
- The profile URL depends only on the Employee ID, so edits never change it. The QR code contains only that URL (error correction L). The barcode is Code 128 of the Employee ID.
- Employee phone and email appear on the online profile only. The card always shows the fixed company contact details.
- Every save re-reads `data.json` and its SHA first, then commits. Old versions stay in Git history (restore from the commit list on GitHub). Admin also has Export and Import.
- Deleting an employee removes only the `data.json` record; the photo and signature files stay in the repository.

## Printing the card
Open `card.html?id=…` → **Download / Print PDF** → destination “Save as PDF” → Margins: None, Scale: 100%, Headers and footers: off, Background graphics: on. Result: 2 pages (front, back), each 55 × 85 mm. Tick “2 mm bleed” for 59 × 89 mm pages with the same trim.
Browser PDFs are sRGB. They are not CMYK or PDF/X; a print shop that needs CMYK must convert in prepress.

## Vendored libraries and fonts
`assets/vendor/qrcode.js` (qrcode-generator), `assets/vendor/JsBarcode.all.min.js`, and WOFF2 fonts in `assets/fonts/` (DM Sans, Caladea, League Spartan; all open fonts under the SIL OFL).

## Updating the site later (keeps your employee data)
Use `micid27-update.zip`. It has only the code (HTML, JS, fonts, vendor libraries, logo, authorized signature) and does NOT contain `data.json`, `photos/` or `signatures/`, so uploading it cannot overwrite your employees. Use `micid27-first-install.zip` only for a brand-new repository.
