# Reagent log

A scan-to-log web app for an iPad. Scan a reagent box, and the app records the reagent, lot, expiration, instrument, line, time and the initials of whoever is signed in. You only choose Line A or Line B; the barcode tells the app which instrument.

It works offline after the first visit. **All data stays on the device**, in the browser's own storage. This repository holds only the app. Never upload backups, monthly files or lot lists here.

## Put it online

1. Create a repository on GitHub, for example `reagent-log`.
2. Choose **Add file > Upload files**, drag in everything from this folder (keep the subfolders), and commit.
3. Open **Settings > Pages**. Under **Branch** choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the page shows your address: `https://YOUR-NAME.github.io/reagent-log/`

GitHub Pages needs a public repository on a free account. The code is then public, but the log is not.

## Set up the iPad

1. Open the address in Safari.
2. Tap **Share > Add to Home Screen**, then always open it from that icon. The icon and the Safari tab keep separate data.
3. Tap **Start a new log** and create the first admin.
4. Under **Admin > Staff**, add each person with a temporary PIN. Add a second admin.
5. Under **Admin > Backup**, import a lot list if you have one.
6. Pair the scanner in **Settings > Bluetooth**. Set the scanner to keyboard (HID) mode, US keyboard, sending Enter after each scan.

## Every month

A new month starts by itself. An admin opens **Admin > Monthly files**, makes the Excel file, saves it with the lab records, checks it, and marks the month as filed.

## Every week

An admin makes a backup under **Admin > Backup** and saves it somewhere other than the iPad. Deleting the Home Screen icon or clearing website data deletes the log.

## Limits

- One device is one log. Two iPads do not share data.
- PINs identify people to each other. They are not strong protection against someone with technical access to an unlocked iPad.
- Get the lab's approval, and compare the app with the current log, before relying on it as the official record.

## Changing the app

Edit the files, then raise `VERSION` in `sw.js` so iPads fetch the new copy. The starting product list is in `js/products.js`. Run `node --test` to check the barcode reader.

ExcelJS (MIT) and Atkinson Hyperlegible (its license is in `fonts/`) are included.
