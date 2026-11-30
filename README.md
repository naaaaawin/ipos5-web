# iPOS Web Professional — MySQL starter

Independent POS implementation inspired by common iPOS 5 workflows. Not affiliated with or a copy of iPOS software.

## Stack
- React + Vite frontend
- Express API (Vercel Functions compatible)
- MySQL-compatible database (TiDB Cloud Starter or Aiven MySQL)

## Included working modules
- Dashboard metrics
- Product list, create/update/delete
- Checkout cart, payment and change calculation
- Sales transaction persistence and stock decrement in a DB transaction
- Sales history
- Stock receiving screen connected to weighted-average/FIFO inventory costing
- MySQL schema and starter data

## Database
Run `server/sql/schema.sql` in your MySQL-compatible database. The schema uses standard MySQL 8 syntax.

Set `DATABASE_URL` or the individual `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` variables. For TiDB, use TLS and set `DB_SSL=true`.

## Local development
1. Install Node.js 20+ and MySQL 8+ (or a remote MySQL-compatible database).
2. Copy `server/.env.example` to `server/.env` and fill the database credentials.
3. Run `npm install`, `npm install --prefix server`, `npm install --prefix client`.
4. Run `npm run dev` from this folder.
5. Open http://localhost:5173.

## Vercel deployment
Deploy frontend and API as separate Vercel projects from the same GitHub repository:

### API project
- Root Directory: `server`
- Framework: Other
- Build Command: leave empty
- Output Directory: leave empty
- Add database environment variables from `server/.env.example`.
- API entry point: `api/index.js`.

### Frontend project
- Root Directory: `client`
- Framework: Vite
- Build: `npm run build`
- Output: `dist`
- Environment variable: `VITE_API_URL=https://YOUR-API-DOMAIN.vercel.app`

After frontend deployment, set `CLIENT_ORIGIN` on the API project to the exact frontend URL and redeploy.

## Important
This is a functional starter, not yet production-hardened. Before real business use, add authentication and role permissions, audit logs, idempotency keys, tested backup/restore, tax configuration, returns, purchasing, cash closing, and printer-specific receipt testing. Never commit database credentials.

## Implementasi HPP dua metode (versi pengembangan)
- Metode HPP dipilih di menu **Pengaturan** dan disimpan pada `company_settings`. Pada versi ini pengaturan masih satu perusahaan untuk setiap database; untuk beberapa perusahaan dalam satu database masih diperlukan pemisahan data berbasis `company_id`.
- `MOVING_AVERAGE`: HPP penjualan memakai `products.average_cost`; biaya rata-rata tertimbang diperbarui melalui endpoint penerimaan stok.
- `FIFO`: HPP penjualan mengonsumsi `inventory_cost_layers` dari lapisan paling lama.
- Penerimaan stok awal/berikutnya dapat dicatat melalui menu **Stok Masuk** (terhubung ke `POST /api/inventory/receive`) atau melalui API dengan JSON `{ "product_id": 1, "qty": 10, "unit_cost": 2500, "reference": "PB-0001" }`.
- Setiap penjualan menyimpan `total_cogs`, `sale_items.unit_cost`, dan `sale_items.cogs_total`; ringkasan laba kotor tersedia di `GET /api/reports/profit?from=2026-11-01&to=2026-11-30`.
- Skema juga menyiapkan tabel akun dan jurnal, tetapi posting jurnal otomatis, laporan keuangan lengkap, pembelian/retur, import Excel, otorisasi, dan audit trail masih merupakan pekerjaan lanjutan. Jangan gunakan untuk pembukuan produksi sebelum modul-modul tersebut diuji dan dilengkapi.

**Catatan upgrade database:** jalankan `server/sql/schema.sql` pada database MySQL baru sebelum menjalankan aplikasi. Skema ini ditujukan untuk instalasi baru; jangan menimpa database toko yang sudah berisi transaksi.
