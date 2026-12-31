# Registration posters

`poster.html` is the poster for **AI Buildyard '27**, the AI Builders cohort of January 2027. It is the "Final call" version, with registration extended to 6 January. One file makes both formats:

| File | Format | Use |
|---|---|---|
| `ai-builders-jan-2027-a4.pdf` | A4 portrait, vector | Print for college notice boards |
| `ai-builders-jan-2027-a4.png` | 1588 × 2246 px | A4 preview, or sharing where a PDF won't open |
| `ai-builders-jan-2027-post.png` | 1080 × 1350 px (4:5) | WhatsApp and Instagram |

`qr-register.svg` holds the cohort page link:
`https://manageraicoe-vizag-art.github.io/aicoe-cohort/cohort.html?c=ai-builders-jan-2027`, on the cohort website (GitHub Pages). The page describes the cohort and has the Register button.

## Before you circulate them

- **Registration must work.** The site must be connected to Supabase (`web/js/config.js`) and the cohort must be open. Scan the QR code and finish a test registration before you print.
- **The cohort id must match.** The cohort page looks for a cohort whose id is exactly `ai-builders-jan-2027`. If the id is different, the QR code opens a page that can't find the cohort.
- **The dates must match.** In the admin, the cohort's registration deadline must be Wednesday 6 January 2027, and it must run 10–31 January 2027.

## Change and export

Edit `poster.html`. The text is plain HTML. Open it in a browser with `?f=a4` or `?f=post` to see each format. It loads its fonts from Google Fonts and the logos from `../web/assets/`, so keep it in this folder.

Export with headless Chrome, from this folder:

```sh
C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
P="file://$PWD/poster.html"

# WhatsApp / Instagram post
"$C" --headless=new --hide-scrollbars --window-size=1080,1350 --virtual-time-budget=8000 \
  --screenshot="$PWD/ai-builders-jan-2027-post.png" "$P?f=post"

# A4 preview image (2x)
"$C" --headless=new --hide-scrollbars --window-size=794,1123 --force-device-scale-factor=2 --virtual-time-budget=8000 \
  --screenshot="$PWD/ai-builders-jan-2027-a4.png" "$P?f=a4"

# A4 print PDF
"$C" --headless=new --no-pdf-header-footer --virtual-time-budget=8000 \
  --print-to-pdf="$PWD/ai-builders-jan-2027-a4.pdf" "$P?f=a4"
```

For a new cohort, make a new QR code with its id (example with segno: `pip install segno`):

```sh
python3 -c "import segno; segno.make('https://manageraicoe-vizag-art.github.io/aicoe-cohort/cohort.html?c=NEW-ID', error='m').save('qr-register.svg', dark='#121212', border=0, svgclass=None, lineclass=None, omitsize=True)"
```

Then update the dates, the deadline (in the black panel and above "Scan to register"), the "Final call" headline and "Deadline extended" tag, the event badge in the header (`AI Buildyard ’27`) and the `AI Builders cohort · January 2027` line in `poster.html` (the printed address is in `<p class="url">`), and export again. Check that the QR code scans before you send anything.
