# Farmer Card Studio

A local web app for turning West Bengal Farmer Registration Forms into wallet-size PVC cards. The app runs on `127.0.0.1` and processes registration PDFs and photos on your computer. It needs neither an account nor an API key.

## Web version

The hosted site reads PDFs, runs OCR, and creates exports in the browser. Vercel serves the app and its OCR assets. Registration files, portraits, and edited records stay on the device. For the hosted version, exact-size PDFs embed 300 DPI card artwork.

To build the static site locally, run `npm ci` and `npm run build` with Node.js 22 or newer. Serve the generated `dist` directory over HTTP. The included Vercel configuration builds the same static site. The Python launchers below are an independent offline option.

## Start on macOS

1. Unzip the folder.
2. Install Python 3.10 or later. For automatic reading of scanned PDFs, install Tesseract. With Homebrew:

   ```sh
   brew install python tesseract
   ```

   For automatic Bengali field extraction, also run `brew install tesseract-lang`.
3. Open Terminal in the extracted `Farmer_Card_Studio` folder and run:

   ```sh
   sh Start_Studio.command
   ```

   The launcher creates a virtual environment, installs Python dependencies on the first run and opens [http://127.0.0.1:8765](http://127.0.0.1:8765).

## Start on Windows or Linux

- **Windows:** Install Python 3.10 or later with the `py` launcher, and install Tesseract with English language data. Run `Start_Studio.bat`. The app recognizes the standard Tesseract installation under `C:\Program Files\Tesseract-OCR` or an installation on your PATH. Bengali extraction uses the optional `ben` language data.
- **Debian or Ubuntu:** Install prerequisites with `sudo apt install python3 python3-venv tesseract-ocr`. Add `tesseract-ocr-ben` for Bengali OCR. Then run `sh Start_Studio.command` from the extracted folder.
- **Manual launch:** Create a Python virtual environment, install `requirements.txt`, and run `python app.py` inside it. Use `python app.py --port 8766` if the default port is in use.

Dependency installation may require internet access. Once the dependencies are installed, importing forms, editing, previews and exports work offline. If Tesseract is installed outside the standard locations, add it to PATH or set `FARMER_STUDIO_TESSERACT` to its executable path. Restart the studio after installing it.

## Make and print a card

1. Drop one or more registration forms (PDF, up to 20 MB each). Select a record in the queue.
2. Compare the extracted fields with the original form. Edit fields, replace the portrait, or correct the plot rows as needed. The editable form calls the registration document's relationship field **Identifier**.
3. Choose **Front**, **Standard back**, or **Land details** to preview that side. To export a pair, set **PDF back** to the back you want.
4. Select **Download PDF** for exact-size CR80 card pages, **A4 sheet** for an actual-size paper layout, **Side PNG** for the visible side at 300 DPI, or **PNG ZIP** for the front and selected back at 300 DPI. Select a different queue item to export that record.
5. Print at **100% actual size**. For a PVC card printer, choose **CR80 landscape (85.60 × 53.98 mm)**. If the land table has more than four plots, each additional group of four is exported on its own continuation page. The first land page is shown in the preview.

The optional QR code contains the record's Farmer ID and enrollment number as plain text. It is labeled **Record QR**. Every side is marked **NOT OFFICIAL · FOR PERSONAL USE ONLY**. The footer includes the department name and AgriStack website as references.
The card artwork includes the AgriStack wordmark from the [AgriStack website](https://agristack.gov.in/assets/img/logo/Agristack_header_logo.svg) and an illustrative rice-field landscape. The studio credits [Arghyadevs](https://arghyadevs.dev/) and includes a Disclaimer and Terms & Conditions in the site footer.

## Input coverage and privacy

- The extractor is tuned to the first page of the West Bengal Farmer Registration Form supplied as a reference. It uses PDF text and, when installed, local Tesseract OCR. Forms with different layouts may need manual corrections, a replacement portrait or manual land entry. Use **Enter details manually** if a PDF does not parse.
- Bengali fields can be typed in the editor. Automatic Bengali extraction also requires Tesseract's `ben` data.
- Records and photos stay in session memory. The app does not save uploaded PDFs or edit history. Refreshing or closing the page clears the queue. Exported files go to your browser's download location.
- The included example uses fictional data. The source package contains no registration PDFs or farmer photos.
- Stop the studio with Ctrl+C in the launcher window.
