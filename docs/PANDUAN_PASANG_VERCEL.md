# Panduan Vercel untuk GMAHK Galilea

Jika situs sudah terhubung ke Vercel, gunakan proyek yang sedang melayani domain Galilea. Bagian A hanya diperlukan saat menyiapkan koneksi Apps Script untuk pertama kali.

## Bagian A — Sambungkan Apps Script ke Vercel

### 1. Periksa sumber Apps Script

Pastikan proyek Apps Script memuat sumber dari [apps-script-backend](../apps-script-backend), termasuk `VercelApi.gs`, `Website.gs`, `Admin.gs` dan `Admins.html`. Gunakan proyek yang terhubung ke spreadsheet jemaat yang sesuai.

### 2. Buat secret penghubung

1. Pada daftar fungsi di bagian atas editor, pilih `generateGalileaVercelSecret`.
2. Klik **Run/Jalankan**.
3. Izinkan akses jika diminta.
4. Di **Project Settings → Script Properties**, gunakan nilai `GALILEA_VERCEL_API_SECRET` untuk mengisi `GALILEA_API_SECRET` di Vercel. Fungsi ini mempertahankan secret yang masih valid.

Simpan secret hanya di konfigurasi server. Jangan menyalinnya ke log, Git, atau kode browser.

### 3. Buat deployment khusus API

1. Klik **Deploy → New deployment**.
2. Pilih **Web app**.
3. Beri deskripsi `Galilea API`.
4. Execute as: **Me**.
5. Who has access: **Anyone**.
6. Klik **Deploy**.
7. Salin URL yang berakhir `/exec`. Ini adalah `GALILEA_APPS_SCRIPT_API_URL`.

Deployment ini aman untuk viewer karena semua fungsi yang diizinkan dibatasi dalam `VercelApi.gs` dan setiap permintaan wajib membawa secret server.

### 4. Buat deployment khusus admin

1. Klik **Deploy → New deployment** lagi.
2. Pilih **Web app**.
3. Beri deskripsi `Galilea Admin`.
4. Execute as: **User accessing the web app**.
5. Who has access: pilih pengguna yang memiliki **akun Google** atau organisasi gereja Anda.
6. Klik **Deploy**.
7. Salin URL `/exec` yang kedua. Ini adalah `GALILEA_APPS_SCRIPT_ADMIN_URL`.

Deployment admin harus berbeda dari deployment API. Inilah yang membuat login Gmail, multi-role, draft, approval, revisi, dan audit tetap mengenali pengguna yang benar.

## Bagian B — Deploy folder ke Vercel

### Periksa proyek sebelum deploy

Dari direktori utama repositori, jalankan

```bash
npm ci
npm run check
npm run build
```

Gunakan direktori utama repositori untuk situs jemaat. [vercel.json](../vercel.json) mengatur keluaran ke `public-dist/`. Direktori `majelis-galilea/viewer` memiliki konfigurasi tersendiri untuk proyek Majelis. Jika menggunakan CLI, jalankan `npx vercel link` dan pilih proyek yang sesuai sebelum membuat preview.

### Tambahkan tiga Environment Variables

Di Dashboard Vercel buka project → **Settings → Environment Variables**, lalu tambahkan:

| Key | Value |
| --- | --- |
| `GALILEA_APPS_SCRIPT_API_URL` | `https://script.google.com/macros/s/DEPLOYMENT_ID/exec` |
| `GALILEA_APPS_SCRIPT_ADMIN_URL` | `https://script.google.com/macros/s/DEPLOYMENT_ID/exec` |
| `GALILEA_API_SECRET` | Nilai properti skrip pada langkah A2 |

Gunakan URL dan secret yang sesuai untuk tiap lingkungan. Periksa nama variabel di [`.env.example`](../.env.example).

Perubahan konfigurasi berlaku pada deployment baru. Periksa preview dengan langkah di bawah sebelum merilis ke produksi.

## Bagian C — Tes setelah deploy

Ganti `domain-anda.vercel.app` dengan alamat Vercel Anda.

### 1. Tes jembatan API

Buka:

```text
https://domain-anda.vercel.app/api/gas
```

Hasil yang benar:

```json
{"ok":true,"service":"Galilea Vercel API Bridge","configured":true}
```

Jika `configured:false`, environment variable belum masuk ke deployment terbaru.

### 2. Tes viewer

Buka halaman utama. Loader harus hilang dan data beranda muncul. Coba juga:

- Jadwal → Ringkasan dan Jadwal Lengkap.
- Sekolah Sabat → materi dan pembaca.
- Alkitab → kitab, pasal, dan ayat.
- Lagu Sion → pilih nomor lagu.
- Ganti bahasa serta mode terang/gelap.

### 3. Tes admin

Buka:

```text
https://domain-anda.vercel.app/admin
```

Anda akan diarahkan ke Google Apps Script lalu login dengan Gmail yang terdaftar sebagai admin. Jangan menambahkan kata lain di belakang URL `/admin`.

## Jika data Spreadsheet berubah

Perubahan konten spreadsheet tidak memerlukan deploy Vercel ulang. Viewer mengambil data dari Apps Script dan menyimpan sebagian data di perangkat. Materi harian mengikuti tanggal WITA.

## Jika kode Apps Script berubah

Periksa hasil **Apps Script Auto-Sync** di GitHub Actions setelah perubahan backend masuk ke `main`. Pastikan deployment Admin dan API berhasil diperbarui. Lihat [panduan rilis dan kuota versi](../README.md#apps-script-version-capacity-and-recovery) jika proses berhenti.

## Jika kode Vercel berubah

Periksa hasil build dan preview Vercel pada pull request. Setelah perubahan masuk ke `main`, periksa deployment produksi pada proyek Vercel yang sama.

## Pemecahan masalah singkat

- **Halaman berhenti di loader:** buka `/api/gas`; pastikan `configured:true`, kemudian cek URL API dan secret.
- **Backend mengirim HTML:** `VercelApi.gs` belum ikut dalam versi deployment API terbaru.
- **Admin tidak mengenali Gmail:** Anda memakai URL deployment API untuk admin. Isi `GALILEA_APPS_SCRIPT_ADMIN_URL` dengan deployment yang berjalan sebagai **User accessing the web app**.
- **Perubahan environment variable tidak terbaca:** lakukan redeploy karena perubahan env tidak diterapkan pada deployment lama.
- Jika data masih lama, muat ulang saat perangkat terhubung ke internet dan periksa versi aset di `index.html` dan `sw.js`.
