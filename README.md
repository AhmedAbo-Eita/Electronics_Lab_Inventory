# Electronics Lab Inventory v2.2.0 (Desktop + React Native Mobile)

A unified, offline-first electronics laboratory inventory and BOM readiness system featuring a **Windows Desktop Application (Electron)** and a **Mobile Companion App (React Native / Expo)** sharing the same GPT-6 Astra design language, animations, database schema, and remote MySQL synchronization.

---

## Repository Structure

```
Electronics_Lab_Inventory/
├── desktop-app/                 # Electron Desktop Application & Embedded Sync Bridge
│   ├── assets/                  # Logos, icons, and UI graphics
│   ├── data/                    # Persistent SQLite DB (lab_inventory.db) & MySQL config
│   ├── src/
│   │   ├── backend/             # Node/Electron backend + syncBridgeServer.js (port 47820)
│   │   └── frontend/            # GPT-6 Astra Desktop UI
│   ├── package.json
│   └── README.md
│
└── mobile-app/                  # React Native (Expo TypeScript) Mobile Application
    ├── assets/                  # Shared Astra logos & app icon
    ├── src/
    │   ├── components/          # CameraScannerModal, BottomSlideSheet, Explorer tables, Modals
    │   ├── database/            # Offline-first expo-sqlite engine (identical schema)
    │   ├── services/            # scrypt auth, MySQL sync client, XLSX/CSV, Dual-Engine label analyzer
    │   ├── theme/               # GPT-6 Astra Dark Space & Editorial Light tokens + motion curves
    │   ├── types/               # TypeScript models
    │   └── utils/               # Component normalization, BOM analyzer & audit diff helpers
    ├── sync-bridge/             # Standalone zero-Electron Sync Bridge for Railway / Cloud / LAN
    ├── App.tsx
    └── README.md
```

---

## Quick Start

### 1. Desktop App (`desktop-app/`)
```bash
cd desktop-app
npm install
npm start
```
When the Desktop App runs, it automatically starts the **Mobile Sync Bridge** on port `47820` (`http://<YOUR-PC-LAN-IP>:47820`), visible in **Settings -> Database**.

You can also run the bridge headless without Electron:
```bash
cd desktop-app
npm run sync-server
```

### 2. Mobile App (`mobile-app/`)
```bash
cd mobile-app
npm install
npx expo start
```
Scan the QR code using **Expo Go** on Android or iOS, and open **Settings -> Database** to connect to your Sync Bridge URL & shared MySQL server.

See [mobile-app/README.md](mobile-app/README.md) and [desktop-app/README.md](desktop-app/README.md) for detailed configuration guides.
