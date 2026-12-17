# Website Manajemen Inventaris dan Keuangan Toko

Aplikasi web untuk membantu pemilik toko mengelola persediaan barang, pembelian, penjualan, pengeluaran operasional, serta laporan omzet dan keuntungan dalam satu sistem.

Dokumen ini menjelaskan fitur-fitur utama dan gambaran penggunaan aplikasi. Implementasi akhir harus mengikuti fitur yang benar-benar tersedia pada source code.

## 1. Fitur Utama

### Dashboard
- Menampilkan jumlah jenis barang dan total unit stok.
- Menampilkan barang dengan stok menipis dan barang habis.
- Ringkasan omzet hari ini dan omzet bulan berjalan.
- Ringkasan pengeluaran bulan berjalan.
- Estimasi laba bersih.
- Grafik omzet, pengeluaran, dan perbandingan keuangan.
- Daftar transaksi terbaru dan aktivitas stok.

### Manajemen Barang / Inventaris
- Menambah, melihat, mengubah, dan mengarsipkan data barang.
- Menyimpan kode barang (SKU), nama, kategori, satuan, harga beli, harga jual, jumlah stok, dan batas minimum stok.
- Menambahkan foto barang (opsional).
- Mencari, memfilter, dan mengurutkan data barang.
- Menampilkan status stok: tersedia, menipis, atau habis.
- Menghitung nilai persediaan berdasarkan jumlah stok dikalikan harga beli.
- Impor dan ekspor data barang apabila didukung implementasi.

### Kategori Barang
- Menambah dan mengubah kategori.
- Mengelola kategori agar daftar barang lebih terorganisir.
- Mencegah penghapusan kategori yang masih digunakan tanpa penanganan yang aman.

### Barang Masuk dan Pembelian
- Mencatat pembelian barang dari pemasok.
- Menyimpan nomor transaksi, tanggal, pemasok, barang, kuantitas, dan harga beli.
- Menghitung total pembelian.
- Menambah stok secara otomatis setelah pembelian berhasil disimpan.
- Menyimpan riwayat pembelian dan pergerakan stok.
- Menyediakan bukti atau detail transaksi pembelian.

### Penjualan / Kasir
- Mencari barang berdasarkan nama atau SKU.
- Memasukkan barang ke keranjang penjualan.
- Mengubah jumlah barang dan menghitung subtotal secara otomatis.
- Menghitung diskon, pajak jika diaktifkan, total pembayaran, dan kembalian.
- Mendukung metode pembayaran seperti tunai, transfer, dan QRIS.
- Mengurangi stok secara otomatis setelah transaksi berhasil.
- Membuat nomor transaksi dan menyimpan riwayat penjualan.
- Menampilkan atau mencetak struk.
- Menangani pembatalan dan retur melalui catatan transaksi pembalik.

### Riwayat Penjualan
- Melihat daftar transaksi penjualan.
- Mencari transaksi berdasarkan nomor transaksi.
- Memfilter transaksi berdasarkan tanggal, kasir, atau metode pembayaran.
- Melihat detail barang, jumlah, diskon, dan total transaksi.
- Menelusuri pembatalan atau retur.

### Pengeluaran Toko
- Mencatat pengeluaran operasional toko.
- Mengelompokkan pengeluaran, misalnya listrik, air, internet, sewa, gaji, transportasi, dan perlengkapan.
- Menyimpan tanggal, kategori, deskripsi, nominal, metode pembayaran, dan catatan.
- Mengunggah bukti pembayaran jika diperlukan.
- Melihat total pengeluaran berdasarkan periode.
- Mencari dan memfilter riwayat pengeluaran.

### Laporan Omzet
- Menampilkan omzet per bulan dan per tahun.
- Membandingkan omzet bulan berjalan dengan bulan sebelumnya.
- Menampilkan jumlah transaksi dan jumlah barang terjual.
- Menampilkan rata-rata nilai transaksi.
- Menampilkan produk terlaris.
- Menampilkan grafik omzet harian dan bulanan.
- Memfilter laporan berdasarkan periode, metode pembayaran, atau kasir.
- Menyediakan fitur cetak dan ekspor jika didukung implementasi.

### Laporan Keuangan
- Menampilkan omzet bersih.
- Menampilkan harga pokok penjualan (HPP).
- Menampilkan laba kotor.
- Menampilkan pengeluaran operasional.
- Menampilkan estimasi laba bersih.
- Memisahkan pembelian stok dari pengeluaran operasional.
- Menyediakan ringkasan dan grafik keuangan per periode.

### Riwayat Stok
- Mencatat barang masuk dari pembelian.
- Mencatat barang keluar dari penjualan.
- Mencatat penyesuaian stok oleh admin.
- Mencatat retur dan pembatalan.
- Menampilkan stok sebelum dan sesudah perubahan.
- Menyimpan waktu, pengguna, alasan, dan referensi transaksi.
- Memberikan peringatan ketika stok mencapai batas minimum.

### Pemasok
- Menambah, melihat, mengubah, dan mengarsipkan data pemasok.
- Menyimpan nama, nomor telepon, alamat, email, dan catatan.
- Melihat riwayat pembelian dari pemasok.

### Pengguna dan Hak Akses
- Login dan logout.
- Peran Admin/Pemilik dan Kasir/Staff.
- Admin memiliki akses untuk mengelola data dan laporan.
- Kasir memiliki akses untuk melihat stok dan memproses penjualan sesuai izin.
- Pembatasan akses harus diterapkan pada backend.
- Password harus disimpan menggunakan hashing yang aman.

### Pengaturan
- Mengatur nama, alamat, nomor telepon, dan logo toko.
- Mengatur mata uang (default Rupiah/IDR).
- Mengatur pajak jika diperlukan.
- Mengatur batas minimum stok.
- Mengatur informasi pada struk.
- Mengelola profil dan password pengguna.

## 2. Ringkasan Perhitungan

Agar laporan tidak mencampur omzet, arus kas, dan keuntungan, gunakan definisi berikut:

| Istilah | Perhitungan |
|---|---|
| Nilai persediaan | Stok tersedia × harga beli per unit |
| Omzet bersih | Penjualan berhasil setelah diskon − retur/refund yang sah |
| HPP | Biaya modal dari barang yang benar-benar terjual |
| Laba kotor | Omzet bersih − HPP |
| Laba bersih estimasi | Laba kotor − pengeluaran operasional |

**Catatan penting:**
- Pembelian stok menambah persediaan dan dicatat sebagai arus kas keluar.
- Pembelian stok tidak boleh seluruhnya langsung dianggap sebagai biaya operasional atau pengurang laba.
- HPP dihitung dari barang yang sudah terjual.
- Retur, refund, dan pembatalan harus tercatat agar laporan tetap akurat.
- Metode perhitungan HPP, misalnya FIFO atau rata-rata tertimbang, harus dipilih dan diterapkan secara konsisten.

## 3. Alur Penggunaan

1. Admin masuk ke aplikasi.
2. Admin mengatur profil toko, akun pengguna, kategori, dan pemasok.
3. Admin menambahkan data barang beserta harga beli, harga jual, stok awal, dan batas minimum stok.
4. Ketika toko membeli barang, admin mencatat pembelian melalui menu Barang Masuk/Pembelian.
5. Stok bertambah otomatis setelah pembelian berhasil disimpan.
6. Kasir memproses transaksi melalui menu Penjualan/Kasir.
7. Stok berkurang otomatis setelah penjualan berhasil.
8. Admin mencatat biaya operasional melalui menu Pengeluaran.
9. Pemilik membuka dashboard dan laporan untuk memantau omzet, pengeluaran, persediaan, dan keuntungan.

## 4. Menu Navigasi

1. Dashboard
2. Data Barang
3. Kategori
4. Barang Masuk/Pembelian
5. Penjualan/Kasir
6. Riwayat Penjualan
7. Pengeluaran
8. Laporan Omzet
9. Laporan Keuangan
10. Riwayat Stok
11. Pemasok
12. Pengguna
13. Pengaturan
14. Logout

Menu yang tersedia dapat menyesuaikan hak akses pengguna.

## 5. Hak Akses Pengguna

| Fitur | Admin/Pemilik | Kasir/Staff |
|---|---:|---:|
| Melihat dashboard | Ya | Sesuai izin |
| Melihat stok barang | Ya | Ya |
| Mengelola data barang | Ya | Tidak |
| Mencatat pembelian stok | Ya | Sesuai izin |
| Memproses penjualan | Ya | Ya |
| Melihat laporan keuangan | Ya | Sesuai izin |
| Mencatat pengeluaran | Ya | Sesuai izin |
| Menyesuaikan stok manual | Ya | Tidak |
| Mengelola pengguna | Ya | Tidak |
| Mengubah pengaturan toko | Ya | Tidak |

## 6. Struktur Teknologi yang Disarankan

Jika proyek dimulai dari awal, teknologi yang dapat digunakan:
- **Backend:** Laravel.
- **Frontend:** Blade, HTML, CSS, JavaScript, dan framework CSS seperti Bootstrap atau Tailwind CSS.
- **Database:** MySQL atau MariaDB.
- **Grafik:** Chart.js atau pustaka grafik sejenis.
- **Ekspor laporan:** PDF dan Excel/CSV sesuai kebutuhan.

Jika repository sudah memiliki stack teknologi, pertahankan teknologi yang ada kecuali ada alasan teknis yang kuat untuk menggantinya.

## 7. Struktur Data Database yang Disarankan

Tabel utama:
- `users`
- `products`
- `categories`
- `suppliers`
- `purchases`
- `purchase_items`
- `sales`
- `sale_items`
- `expenses`
- `expense_categories`
- `stock_movements`
- `returns` atau `refund_records`
- `settings`
- `activity_logs`

Gunakan foreign key, indeks, validasi, dan database transaction untuk menjaga konsistensi data.

## 8. Keamanan dan Keandalan

- Gunakan autentikasi untuk halaman privat.
- Terapkan pemeriksaan hak akses pada backend.
- Lindungi aplikasi dari SQL injection, XSS, dan CSRF.
- Jangan menyimpan password dalam bentuk teks biasa.
- Cegah stok menjadi negatif.
- Gunakan database transaction untuk pembelian, penjualan, retur, dan penyesuaian stok.
- Catat setiap perubahan stok dan transaksi keuangan.
- Gunakan arsip atau soft delete untuk data yang memiliki riwayat transaksi.
- Lakukan backup database secara berkala.
- Jangan menyimpan kredensial asli di repository publik.

## 9. Pengujian Fitur Utama

Sebelum aplikasi digunakan, uji setidaknya skenario berikut:

1. Menambahkan barang dengan stok awal 10 unit.
2. Mencatat pembelian 5 unit dan memastikan stok menjadi 15 unit.
3. Menjual 3 unit dan memastikan stok menjadi 12 unit.
4. Mencoba menjual barang melebihi stok dan memastikan transaksi ditolak.
5. Mencatat pengeluaran operasional dan memastikan laporan pengeluaran bertambah.
6. Memeriksa laporan bulanan dan memastikan omzet, HPP, pembelian stok, pengeluaran operasional, serta laba dihitung terpisah.
7. Memproses retur atau pembatalan dan memastikan stok serta laporan diperbarui.
8. Mencoba membuka halaman admin menggunakan akun tanpa izin dan memastikan akses ditolak.
9. Memastikan data tetap tersimpan setelah logout dan login kembali.

## 10. Status Implementasi

Gunakan daftar berikut untuk menandai perkembangan proyek:

- [ ] Autentikasi dan hak akses
- [ ] Dashboard
- [ ] Manajemen barang
- [ ] Kategori barang
- [ ] Pemasok
- [ ] Pembelian dan barang masuk
- [ ] Penjualan/kasir
- [ ] Riwayat penjualan
- [ ] Pengeluaran operasional
- [ ] Laporan omzet bulanan
- [ ] Laporan keuangan dan laba
- [ ] Riwayat pergerakan stok
- [ ] Retur dan pembatalan
- [ ] Pengaturan toko
- [ ] Cetak struk
- [ ] Ekspor laporan
- [ ] Backup database
- [ ] Pengujian seluruh alur utama

Tandai fitur sebagai selesai hanya setelah fitur tersebut benar-benar sudah diimplementasikan dan diuji.

---

**Catatan:** README ini merupakan dokumentasi kebutuhan dan daftar fitur aplikasi. Sesuaikan bagian teknologi, perintah instalasi, konfigurasi, dan status implementasi dengan source code aktual sebelum dipublikasikan bersama repository.
