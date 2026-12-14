# Metadata aplikasi (opsional)

Data aplikasi diambil otomatis dari Appteka oleh `scripts/build-apps.mjs`.
Folder ini hanya untuk **menimpa** sebagian data, misalnya deskripsi versi
Inggris atau screenshot pilihan sendiri.

Buat berkas `apps/<package>.json`. Nama berkas bebas, yang penting ada field
`package` yang cocok dengan package aplikasi.

```json
{
  "package": "net.aokaze.osulink",
  "label": "OsuLink",
  "category": "Tools",
  "description": "Custom English description shown on the detail page.",
  "whats_new": "Version 0.0.2\n- Fix bridge reconnect",
  "screenshots": [
    "https://cdn.zhyllanfyllah.my.id/cdn/privite/assets/aokaze-studio/shot-1.jpg"
  ],
  "source_url": "https://github.com/Jirankun/OsuLink",
  "hidden": false
}
```

| Field | Fungsi |
| --- | --- |
| `label` | Nama tampilan aplikasi. |
| `category` | Kategori yang ditampilkan. |
| `description` | Deskripsi di setiap halaman versi aplikasi. |
| `whats_new` | Isi bagian "What's new". |
| `screenshots` | Daftar URL gambar, menggantikan screenshot dari Appteka. |
| `source_url` | Tautan kode sumber; menampilkan tombol Source. |
| `hidden` | `true` untuk menyembunyikan app dari daftar. |

Field lain (versi, ukuran, izin, unduhan, tautan Appteka) selalu diisi dari
Appteka dan tidak perlu ditulis di sini. Metadata ini dipakai di semua
halaman versi aplikasi (`app/pkg/<package>/<versi>/`).
