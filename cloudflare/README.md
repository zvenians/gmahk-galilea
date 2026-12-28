# Migrasi Galilea ke Cloudflare

Status awal nonaktif. Vercel dan Apps Script tetap melayani website. Tabel konten GW.SHEETS dan GA.SHEETS memakai D1 setelah aktivasi. Jadwal Triwulan serta lembar jadwal cadangan tetap memakai Google Sheets. Sumber API pihak ketiga, aset antarmuka dan YouTube tetap di sumbernya.

## Persiapan

1. Verifikasi pemilik proyek Apps Script, akses spreadsheet privat dan folder media. Pastikan hanya operator tepercaya yang dapat mengedit skrip. Jika skrip terikat ke spreadsheet bersama, pisahkan ke proyek mandiri yang terlindungi sebelum menyimpan rahasia. Editor skrip dapat membaca Script Properties dan mengakses data layanan. Batasi akses ke cadangan juga.
2. Cadangkan kedua spreadsheet, folder Drive, Script Properties dan versi deployment. Uji pemulihan. Jalankan cfInventory_ dari editor sebagai pemilik. Periksa formula, skema, file nonpublik, subfolder, aset di luar folder, dan sisa kuota akun. Impor berhenti pada formula atau tabel JSON di atas 1.800.000 byte. Pecah tabel yang besar sebelum aktivasi. Perhatikan pertumbuhan log audit. Setiap perubahan menulis ulang satu tabel dengan pemeriksaan revisi.
3. Gunakan D1 baru, R2 Standard privat kosong dan Worker khusus. Periksa biaya akun terlebih dahulu. Dari direktori cloudflare dengan Wrangler yang sudah masuk, jalankan perintah berikut. Isi database_id lokal sebelum menjalankan migrasi SQL.

```sh
cp wrangler.example.jsonc wrangler.jsonc
npx wrangler d1 create galilea-content
npx wrangler r2 bucket create galilea-media
# Isi database_id di wrangler.jsonc
npx wrangler d1 execute galilea-content --remote --file schema.sql
npx wrangler deploy
npx wrangler secret put SECRET
```

4. Simpan rahasia acak yang sama (minimal 32 karakter) di GALILEA_CF_SECRET dan origin HTTPS Worker tanpa garis miring akhir di GALILEA_CF_ORIGIN dalam Script Properties. Jangan simpan rahasia di Git. Biarkan GALILEA_CF_ACTIVE kosong. Pastikan binding menunjuk ke sumber daya baru. Hanya GET/HEAD media publik yang boleh diakses tanpa autentikasi.
5. Bekukan penulisan oleh admin, formulir layanan dan pemicu terjadwal saat menyalin data akhir. Jalankan cfImport_ dari editor. Jika waktu eksekusi habis, ulangi dengan tujuan yang sama. Setiap bagian file diverifikasi dengan SHA-256 dan kemajuan dicatat di Script Properties. Impor hanya mengambil file publik langsung di folder media admin dan kedua PDF unduhan. File privat, format yang tidak didukung, tautan lain dan referensi Drive yang tersisa perlu ditinjau terpisah. Periksa batas Script Properties untuk koleksi besar. Jika sumber berubah, hentikan dan rekonsiliasi sebelum melanjutkan. Impor tidak menimpa tabel yang berbeda.
6. Cocokkan jumlah baris, berkas, akses privat, URL dan tanggal. Uji di salinan staging sebelum produksi. Uji login tiap peran, berita, gambar, video, PDF, formulir privat, persetujuan, layanan dan edit jadwal. Aktifkan GALILEA_CF_ACTIVE=1 hanya sesudah verifikasi lengkap, terapkan versi backend yang sama ke viewer dan admin, lalu segarkan cache. Buka kembali penulisan setelah uji. Periksa akses lama ke Drive dan cabut yang sudah tidak diperlukan.

## Operasi dan pemulihan

Batas aplikasi 9 GB menghitung reservasi termasuk sesi gagal. Peringatan dimulai pada 8 GB. Periksa reservasi yatim dan unggahan tidak selesai sebelum membersihkannya. Kuota operasi, pemakaian akun lain dan biaya Cloudflare tidak dibatasi oleh kode ini. Pantau D1, R2 dan Workers. Cadangan JSON dari admin mencakup tabel D1, cadangkan R2 dan jadwal terpisah.

Untuk kembali, bekukan penulisan, ekspor perubahan baru di D1 dan R2 lalu rekonsiliasi ke sumber lama. Hapus flag aktif, pulihkan deployment sebelumnya dan segarkan cache. Jangan hapus sumber atau salinan sampai hasil diverifikasi.
