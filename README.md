# google-authenticator-to-apple-passwords

**Convert Google Authenticator export QR codes (`otpauth-migration://`) into individual Apple Passwords-compatible 2FA QR codes (`otpauth://`).**

Supports single or multiple QR screenshots, single or multiple 2FA keys per QR code, and **automatically sorts multi-part export screenshots** in the correct order (`1/N ... N/N`). Zero build tools, zero external network requests, 100% client-side.

> **GitHub Repository Description (for SEO):**  
> `Convert Google Authenticator export QR codes (otpauth-migration://) into Apple Passwords-compatible 2FA QR codes (otpauth://). Auto-sorts multi-part screenshots and runs 100% locally in your browser.`
>
> **Suggested GitHub Topics:**  
> `google-authenticator` `apple-passwords` `2fa` `totp` `otpauth-migration` `qr-code` `offline-first` `privacy`

---

## Security First: Run Offline!

Your 2FA export QR codes contain **raw secret keys** to your accounts.

- **Recommended (Safest):** Download/clone this repository, **disconnect from the internet** (turn off Wi-Fi / unplug Ethernet), and open `index.html` locally in your browser. All QR decoding and generation libraries are vendored locally in `vendor/` — **no external CDNs or servers are ever contacted**.
- **Online (GitHub Pages):** You can also host and use this tool online via GitHub Pages: [https://vasya0500.github.io/google-authenticator-to-apple-passwords/](https://vasya0500.github.io/google-authenticator-to-apple-passwords/). Even online, everything runs strictly in your browser (`Zero-server`), though running locally while offline is always the gold standard for 2FA secrets.

---

## Features

- **1 or Multiple Screenshots:** Drop 1 screenshot or all 5+ screenshots from a Google Authenticator export at once (or paste from clipboard with `Ctrl+V` / `Cmd+V`).
- **1 or Multiple 2FA Keys per QR:** Extracts every account inside each `otpauth-migration://` payload, as well as standard `otpauth://` QR codes.
- **Automatic Screenshot Ordering:** Reads the embedded Protobuf `batch_id`, `batch_index`, and `batch_size` fields to sort screenshots in exact order (`Part 1 of 5`, `Part 2 of 5`, ...), deduplicate repeats, and warn if any screenshot is missing.
- **Apple Passwords Ready:**
  - Individual scannable `otpauth://` QR codes (click any QR to enlarge).
  - **Open in Passwords** button (`otpauth://` link) for direct import on macOS.
  - **Copy Secret (Base32)** and **Copy URI** buttons.
  - **Scanned** checklist toggle so you never lose track during large migrations.
  - **Export CSV** for bulk import into Apple Passwords (macOS Sequoia+) or other password managers.

---

## How to Use

### Option 1: Local & Offline (Recommended)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/vasya0500/google-authenticator-to-apple-passwords.git
   cd google-authenticator-to-apple-passwords
   ```
2. **Disconnect from the internet.**
3. Open `index.html` directly in your browser (double-click), **or** start a tiny local server:
   ```bash
   # Node.js
   npx serve .

   # or Python
   python3 -m http.server 8080
   ```
4. Export your accounts in **Google Authenticator**:
   `Menu (☰) → Transfer accounts → Export accounts` → take screenshots of the QR code(s).
5. Drag & drop the screenshots into the page (in any order).
6. In **Apple Passwords** (iOS 18+ / macOS Sequoia+):
   - Open an entry (or create `+`) → **Set Up Verification Code** → **Scan QR Code**, and scan each generated QR code (or click **Open in Passwords** on Mac).
7. When finished, delete the screenshots from your device and Trash.

### Option 2: GitHub Pages (Auto-Deploy Included)

This repository includes `.github/workflows/deploy-pages.yml` for automatic deployment:

1. Push this repo to GitHub (`main` branch).
2. Go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. Every push to `main` will automatically deploy the static site to [https://vasya0500.github.io/google-authenticator-to-apple-passwords/](https://vasya0500.github.io/google-authenticator-to-apple-passwords/).

---

## Project Structure

Simple, transparent, zero-build codebase:

- `index.html` — Page markup & layout
- `styles.css` — Clean responsive styles (auto light/dark mode)
- `decoder.js` — Pure JS Protobuf wire reader, Base32 encoder, `otpauth-migration://` decoder, and batch sorter
- `app.js` — UI logic, drag-and-drop / clipboard image scanning, QR rendering, CSV export
- `vendor/jsQR.js` — Local QR code image reader
- `vendor/qrcode.js` — Local QR code SVG generator
- `test/decoder.test.js` — Unit tests for the decoder (`node --test`)

---

## Running Tests

```bash
node --test test/decoder.test.js
```

---

## License

MIT — see [LICENSE](LICENSE).
