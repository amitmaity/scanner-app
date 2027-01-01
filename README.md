# Scanner App

A document scanner PWA in the spirit of Adobe Scan. Everything runs in the browser: scans, including their recognised text, never leave the device.

## Features

**Scanning**
- Live page outline, with automatic capture once a page is held steady
- Continuous scanning: photos become cropped, enhanced pages in the background while you carry on
- Modes for documents, whiteboards, books (split into two pages), ID cards (both sides on one A4 page at real size) and business cards
- Flash light where the device supports it; full sensor resolution where the browser supports it
- Import several photos at once, and PDFs

**Editing**
- Adjust borders (drag, or arrow keys), rotate, retake
- Filters: Auto (evens out shadows and whitens paper), Original, Light text, Whiteboard, Gray, B&W, plus brightness and contrast
- Clean up stains and marks with a brush; pen and highlighter; undo and redo
- Select several pages to rotate, filter, export or delete; drag to reorder; undo a delete
- Edits always start from the original photo, so nothing is lost by changing your mind

**Text**
- On-device text recognition (English, Spanish, French, German, Italian, Portuguese)
- Searchable PDFs, copy or download text, search across all scans
- Save a business card as a contact

**Library and export**
- Search, sort, rename, duplicate and combine scans
- PDF (A4, Letter, Legal or fitted; three file sizes), JPEG, PNG or text, by download or the system share sheet
- Offline-capable; asks the browser to keep saved scans from being evicted

## Development

```bash
npm install   # also fetches OpenCV.js (checksum-verified) and copies the OCR and PDF files to public/
npm run dev
```

To move to another OpenCV.js release, update `OPENCV_URL` and `OPENCV_SHA256` together in `scripts/download-opencv.js`. Text recognition and PDF import follow the package versions; run `node scripts/copy-assets.js` after changing them without a full install.

```bash
npm test      # unit and component tests
npm run lint
```

Open http://localhost:5173/scanner-app/ (camera requires HTTPS or localhost).

## Build

```bash
npm run build
npm run preview
```

## Deploy

Push to `main` branch. GitHub Actions builds and deploys to GitHub Pages. Pull requests run lint, tests and the build without deploying.

Ensure repository Settings → Pages → Source is set to **GitHub Actions**.

The app will be available at [https://amitmaity.github.io/scanner-app/](https://amitmaity.github.io/scanner-app/).

## Install & offline use

1. Open the app in Chrome, Edge, or Safari at the URL above.
2. **Android/Desktop:** tap **Install** when prompted, or use the browser menu → *Install app*.
3. **iPhone/iPad:** tap Share → *Add to Home Screen*.
4. Visit once while online so the service worker can cache the app and OpenCV (~10 MB).
5. After that, scanning, editing and exporting work offline. Text recognition and PDF import download their files (about 7 MB and 1.5 MB) the first time they are used, and work offline from then on.

## Tech Stack

- React + Vite + TypeScript
- vite-plugin-pwa
- OpenCV.js (self-hosted), run in a Web Worker so image processing never blocks the UI
- Tesseract.js for text recognition, PDF.js for PDF import (both self-hosted, loaded on first use)
- jsPDF
- Zustand + IndexedDB
