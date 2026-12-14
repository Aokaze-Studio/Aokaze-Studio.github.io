# Aokaze Studio

Toko aplikasi Aokaze Studio. Halaman utama menampilkan daftar aplikasi; setiap
aplikasi punya halaman statis sendiri untuk setiap versi, dibuat oleh GitHub
Actions dari data worker Appteka.

```
index.html                    daftar aplikasi (halaman utama)
data/apps.json                daftar lengkap aplikasi + data tiap versi
app/pkg/<package>/<versi>/    halaman statis per aplikasi per versi (hasil build)
apps/<package>.json           metadata tambahan opsional per aplikasi
scripts/build-apps.mjs        pengambil data + pembuat halaman
worker.js                     proxy Appteka (dipakai skrip build dan aplikasi Android)
```

Halaman per versi memakai bentuk URL:

```
/app/pkg/com.jirankun.zhtml/1.0.1/index.html
```

Nama versi yang sama pada beberapa build diberi akhiran kode versi, misalnya
`0.0.1-2`. Halaman daftar selalu menautkan ke versi terbaru.

## Alur data

1. GitHub Actions menjalankan `node scripts/build-apps.mjs`.
2. Skrip mengambil daftar aplikasi dari worker (`/endpoint`) dan detail tiap
   package (`/app-info`). Browser tidak pernah memanggil Appteka atau worker.
3. Skrip menulis halaman HTML statis ke `app/pkg/<package>/<versi>/`.
4. Skrip menulis `data/apps.json` berisi seluruh data aplikasi dan versinya.
5. Halaman utama membaca `data/apps.json` untuk menampilkan daftar.
6. GitHub Actions menyiapkan file situs dan langsung menerbitkannya ke GitHub
  Pages. Hasil build tidak di-commit kembali ke repository.

## Jadwal workflow

- **Setiap jam**: `17 * * * *` (menit ke-17 UTC, untuk menghindari kepadatan
  jadwal pada awal jam).
- **Manual**: tombol *Run workflow*.
- **Push**: perubahan pada metadata, halaman, sitemap, beranda, atau workflow.

Workflow deploy menggunakan `GITHUB_TOKEN` bawaan dengan izin Pages yang
didefinisikan di file workflow. Buka **Settings → Pages → Build and deployment**
dan pilih **GitHub Actions** sebagai sumber deploy.

### URL dan visibilitas

URL utama situs adalah `https://aokaze-studio.github.io/`. Agar URL tersebut
menjadi root tanpa nama repository, repository GitHub harus bernama
`aokaze-studio.github.io` dan berada pada akun atau organisasi `aokaze-studio`.
Jika nama repository berbeda, GitHub Pages akan memakai URL dengan tambahan
`/<nama-repository>/`; sesuaikan `STORE_URL` di generator dan sitemap dengan URL
tersebut.

GitHub Pages untuk repository privat memerlukan paket GitHub yang mendukungnya.
Jika paket akun tidak mendukung Pages privat, jadikan repository publik atau
gunakan paket yang sesuai. Konten situs Pages sendiri tetap dapat diakses publik.

## Variabel lingkungan

| Variabel          | Dipakai oleh | Default                                         | Keterangan                              |
| ----------------- | ------------ | ----------------------------------------------- | --------------------------------------- |
| `WORKER_URL`      | build        | `https://api-aokaze.zhyllanfyllah.my.id`        | Alamat worker proxy Appteka             |
| `APPTEKA_USER_ID` | build        | `546680`                                        | ID akun Appteka                          |
| `OUT_FILE`        | build        | `data/apps.json`                                | Lokasi JSON daftar aplikasi             |
| `PAGE_DIR`        | build        | `app`                                           | Folder keluaran halaman (`app/pkg/...`) |
| `MAX_APPS`        | build        | `200`                                           | Batas jumlah aplikasi                   |
| `MAX_VERSIONS`    | build        | `20`                                            | Batas versi per aplikasi                |

Contoh lokal:

```bash
node scripts/build-apps.mjs
WORKER_URL=https://api-aokaze.zhyllanfyllah.my.id APPTEKA_USER_ID=546680 node scripts/build-apps.mjs
```

Butuh Node 18+ (`fetch` bawaan). Tidak ada API key.

### Mengatur lewat GitHub

Buka **Settings → Secrets and variables → Actions → Variables** lalu tambah
variabel bila perlu, misalnya `WORKER_URL`, `APPTEKA_USER_ID`, atau
`MAX_VERSIONS`. Kemudian teruskan ke langkah build:

```yaml
      - name: Build apps
        env:
          WORKER_URL: ${{ vars.WORKER_URL }}
          APPTEKA_USER_ID: ${{ vars.APPTEKA_USER_ID }}
          MAX_VERSIONS: ${{ vars.MAX_VERSIONS }}
        run: node scripts/build-apps.mjs
```

## Menjalankan lokal

```bash
node scripts/build-apps.mjs
python3 -m http.server 8080
# buka http://localhost:8080
```

## Menambah aplikasi

1. Publikasikan aplikasi di Appteka dengan akun `APPTEKA_USER_ID`.
2. Jalankan workflow manual atau tunggu jadwal berikutnya.
3. Halaman `app/pkg/<package>/<versi>/` dan entri daftar dibuat otomatis.

Metadata tambahan (label, deskripsi, screenshot, `source_url`, `hidden`)
dibuat lewat `apps/<package>.json`, lihat [`apps/README.md`](apps/README.md).

## Aset CDN

Semua CSS/JS memakai nama berkas tetap dengan flag versi:

- `cdn/privite/css/aokaze-studio/1.0.0.css?v=1.1.0`
- `cdn/privite/js/aokaze-studio/1.0.0.js?v=1.1.0`
- `cdn/public/css/materialZ/1.0.0.css?v=1.1.0`
- `cdn/public/js/materialZ/1.0.0.js?v=1.1.0`
- `cdn/public/css/all-icons/1.0.0.css?v=1.0.0`

Naikkan `?v=` setiap kali berkas berubah; jangan mengganti nama berkas.

## Tema

Situs selalu gelap. Tidak ada sakelar tema terang.

## Tombol unduh

Setiap halaman versi hanya menampilkan **Download on Appteka** yang membuka
halaman aplikasi di Appteka. Tidak ada tautan APK sementara yang kedaluwarsa.

## Worker

`worker.js` adalah proxy tetap Appteka dengan route `/app-info` dan
`/endpoint` (hanya host `appteka.store` dan path `/api/1/`). Skrip build
memakai worker ini, sehingga kuota worker hanya terpakai saat build berjalan,
bukan setiap kunjungan halaman. Komentar di worker dipertahankan.

## Troubleshooting

- **Daftar kosong** — jalankan build; pastikan `data/apps.json` ada.
- **Ikon rusak** — URL ikon bertanda tangan sudah kedaluwarsa; jalankan build.
- **Halaman versi tidak muncul** — cek log `[build-apps]` dan pastikan
  `MAX_VERSIONS` cukup.
- **Deploy Pages gagal** — pastikan sumber deploy di Settings → Pages adalah
  **GitHub Actions**.
- **Domain belum terbuka** — periksa custom domain di Settings → Pages dan DNS
  record subdomain.
- **CSS/JS tidak berubah** — naikkan flag `?v=` di `index.html` dan template
  `scripts/build-apps.mjs`, lalu build ulang.
