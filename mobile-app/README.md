# Lab Inventory Mobile (React Native / Expo)

Mobile companion to the Electronics Lab Inventory Electron Desktop Application, designed with the **GPT-6 Astra** monochrome glass UI, interactive space starfield, spring-animated segmented selectors, slide-up adjustment sheet, BOM Analyzer, and a **Dual-Engine Camera Scanner** for **Stock IN** and **Stock OUT**.

---

## Features

1. **Top Selector (`Inventory` ↔ `BOM Analyzer`)**:
   - **Inventory Explorer**: Searchable, sortable horizontal + vertical data table (with optional compact Card View toggle), Type/Stock/Supplier filter chips, tap-to-filter KPI cards, and inline `−1 / +1` stock buttons.
   - **BOM Analyzer & Build**: Import `.xlsx`/`.xls`/`.csv` BOMs (KiCad/Altium/Eagle), adjust **Boards to Build**, inspect **Ready / Shortages / Max Buildable Boards**, save/load BOM projects, deduct build stock, and export Assembly Pick Lists or BOM Reports.
2. **Slide-Up Bottom Sheet Menu**:
   - Gesture-driven `Collapsed / Peek / Expanded` drawer at the bottom of the screen with:
     - **Scan & I/O**: Quick `Camera Stock IN`, `Camera Stock OUT`, and manual delta adjustments.
     - **Add New**: Full 12-field component form with footprint chips & **Scan Label to Fill**.
     - **Edit Part**: Quick `−10 / −5 / −1 / +1 / +5 / +10` steppers, datasheet opener, delete, and metadata edits.
     - **Search & Tools**: 11-tile Component Inspector + Import/Export Excel, Save DB, Revert, Template, and Clear All.
3. **Dual-Engine Camera Scanner (Stock IN / Stock OUT)**:
   - **Engine 1 — Offline Barcode & Smart Label Parser**: Scans live 1D/2D barcodes (DigiKey/Mouser ANSI MH10.8.2 ECIA DataMatrix & PDF417, LCSC/JLCPCB QR labels, supplier URLs, and 1D part barcodes) + pasteable multi-line label text parser.
   - **Engine 2 — Gemini AI Vision Photo Scan**: Capture a photo of any reel sticker, anti-static bag, or IC marking (or pick from Gallery) to extract MPN, Qty, Type, Value, Footprint, and Supplier via the Gemini Interactions API (`gemini-3.5-flash-lite`), then review live stock projections (`Current → After`) before confirming Stock IN or Stock OUT.
4. **Shared Database & Offline-First SQLite**:
   - Local `expo-sqlite` database (`lab_inventory.db`) with identical tables (`lab_inventory`, `lab_users`, `inventory_audit_log`, `saved_boms`, `saved_bom_items`) and `scrypt` password hashing compatible with the Desktop App.
   - Identical MySQL configuration tab (**Host, Port, Database, Username, Password, Test Connection, Sync Merge, Upload Local → Cloud, Download Cloud → Local**) connecting through either:
     - The **Desktop App's embedded Sync Bridge** (`http://<PC-LAN-IP>:47820`), or
     - The **standalone Sync Bridge** in `mobile-app/sync-bridge/` (run locally or deploy to Railway).

---

## Running the App

```bash
cd mobile-app
npm install
npx expo start
```

### Running the Standalone Sync Bridge (Optional, for Railway or Headless PC)
```bash
cd mobile-app/sync-bridge
npm install
npm start
```
