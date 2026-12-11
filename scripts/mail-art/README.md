# Mail artwork

`make-art.mjs` draws the header of the customer e-mails as PNG files in `frontend/public/mail/`:

- `scene.png` (1200×230, shown at 600×115): two rows of snowy mountains, trees and the snow line, in the colours of the public site.
- `wordmark.png` (shown at 143×32): "ArtWithGab" in the brand typeface, so the mail text needs a single font family.

```bash
node scripts/mail-art/make-art.mjs "$PWD/frontend/node_modules" "$PWD/frontend/node_modules/@fontsource-variable/baloo-2/files/baloo-2-latin-wght-normal.woff2" "$PWD/frontend/public/mail"
```

Gmail strips inline SVG, which is why the art is hosted. Never delete a PNG from `frontend/public/mail/`: mails already delivered keep loading it.
