import http, { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db, DB_PATH, hashPassword, initDatabase, runInTransaction, verifyPassword } from './db.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 5000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'toko_inventaris_dev_secret_key_change_in_prod';

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  email: string;
  role: 'admin' | 'kasir';
}

// ============================================================================
// SECURITY & SESSION HELPERS
// ============================================================================

function signSession(payload: AuthUser): string {
  const data = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 24 * 3600 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token: string): AuthUser | null {
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (Date.now() > parsed.exp) return null;
    return { id: parsed.id, name: parsed.name, username: parsed.username, email: parsed.email, role: parsed.role };
  } catch {
    return null;
  }
}

function getAuthUser(req: IncomingMessage): AuthUser | null {
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)toko_session=([^;]+)/);
  if (!match) return null;
  return verifySession(decodeURIComponent(match[1]));
}

function logActivity(userId: number | null, action: string, entityType: string, entityId: string | number | null, details: string) {
  db.prepare('INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)').run(
    userId,
    action,
    entityType,
    entityId ? String(entityId) : null,
    details
  );
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req: IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function todayISO(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

function currentMonthPrefix(): string {
  return todayISO().slice(0, 7); // YYYY-MM
}

function genInvoice(prefix: string): string {
  const datePart = todayISO().replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

// ============================================================================
// HTTP REQUEST HANDLER
// ============================================================================

export async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  // Serve Static Frontend
  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  try {
    // ------------------------------------------------------------------------
    // A. AUTENTIKASI
    // ------------------------------------------------------------------------
    if (method === 'POST' && pathname === '/api/auth/login') {
      const { identifier, password } = await parseBody(req);
      if (!identifier || !password) {
        sendJson(res, 400, { error: 'Email/username dan password wajib diisi.' });
        return;
      }

      const userRow = db
        .prepare(
          `SELECT u.id, u.name, u.username, u.email, u.password_hash, u.is_active, r.name as role
           FROM users u JOIN roles r ON u.role_id = r.id
           WHERE u.username = ? OR u.email = ?`
        )
        .get(String(identifier).trim(), String(identifier).trim()) as any;

      if (!userRow || !verifyPassword(String(password), userRow.password_hash)) {
        sendJson(res, 401, { error: 'Username/email atau password salah.' });
        return;
      }
      if (!userRow.is_active) {
        sendJson(res, 403, { error: 'Akun Anda sedang dinonaktifkan. Hubungi Admin.' });
        return;
      }

      const authUser: AuthUser = {
        id: userRow.id,
        name: userRow.name,
        username: userRow.username,
        email: userRow.email,
        role: userRow.role,
      };
      const token = signSession(authUser);
      logActivity(authUser.id, 'LOGIN', 'users', authUser.id, `${authUser.username} berhasil login`);

      sendJson(
        res,
        200,
        { user: authUser },
        { 'Set-Cookie': `toko_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400` }
      );
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const user = getAuthUser(req);
      if (user) logActivity(user.id, 'LOGOUT', 'users', user.id, `${user.username} logout`);
      sendJson(res, 200, { message: 'Logout berhasil' }, { 'Set-Cookie': 'toko_session=; HttpOnly; Path=/; Max-Age=0' });
      return;
    }

    // Protect all /api/* routes below
    const user = getAuthUser(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sesi berakhir atau belum login. Silakan login terlebih dahulu.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      sendJson(res, 200, { user });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const { old_password, new_password } = await parseBody(req);
      if (!old_password || !new_password || String(new_password).length < 6) {
        sendJson(res, 400, { error: 'Password baru minimal 6 karakter.' });
        return;
      }
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
      if (!verifyPassword(String(old_password), row.password_hash)) {
        sendJson(res, 400, { error: 'Password lama tidak sesuai.' });
        return;
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(new_password)), user.id);
      logActivity(user.id, 'CHANGE_PASSWORD', 'users', user.id, 'Mengubah password akun');
      sendJson(res, 200, { message: 'Password berhasil diperbarui.' });
      return;
    }

    // ------------------------------------------------------------------------
    // B. DASHBOARD UTAMA
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/dashboard') {
      const today = todayISO();
      const month = urlObj.searchParams.get('month') || currentMonthPrefix();

      const prodStats = db
        .prepare(
          `SELECT
            COUNT(*) as total_types,
            COALESCE(SUM(stock), 0) as total_units,
            COALESCE(SUM(CASE WHEN stock > 0 AND stock <= min_stock THEN 1 ELSE 0 END), 0) as low_stock_count,
            COALESCE(SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END), 0) as out_of_stock_count
           FROM products WHERE is_archived = 0`
        )
        .get() as any;

      const omzetHariIni = (
        db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM sales WHERE status = 'selesai' AND sale_date = ?")
          .get(today) as any
      ).total;

      const salesBulan = db
        .prepare(
          `SELECT
            COALESCE(SUM(s.total_amount), 0) as omzet,
            COALESCE((SELECT SUM(si.quantity * si.buy_price_at_sale) FROM sale_items si JOIN sales s2 ON si.sale_id = s2.id WHERE s2.status = 'selesai' AND substr(s2.sale_date, 1, 7) = ?), 0) as hpp
           FROM sales s WHERE s.status = 'selesai' AND substr(s.sale_date, 1, 7) = ?`
        )
        .get(month, month) as any;

      const pengeluaranBulan = (
        db
          .prepare('SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE substr(expense_date, 1, 7) = ?')
          .get(month) as any
      ).total;

      const labaBersihEstimasi = salesBulan.omzet - salesBulan.hpp - pengeluaranBulan;

      // Grafik 6 bulan terakhir
      const chartMonthly = db
        .prepare(
          `WITH months AS (
            SELECT strftime('%Y-%m', date('now', 'localtime', '-5 months')) as m UNION
            SELECT strftime('%Y-%m', date('now', 'localtime', '-4 months')) UNION
            SELECT strftime('%Y-%m', date('now', 'localtime', '-3 months')) UNION
            SELECT strftime('%Y-%m', date('now', 'localtime', '-2 months')) UNION
            SELECT strftime('%Y-%m', date('now', 'localtime', '-1 months')) UNION
            SELECT strftime('%Y-%m', date('now', 'localtime'))
          )
          SELECT
            m as month,
            COALESCE((SELECT SUM(total_amount) FROM sales WHERE status = 'selesai' AND substr(sale_date, 1, 7) = m), 0) as omzet,
            COALESCE((SELECT SUM(amount) FROM expenses WHERE substr(expense_date, 1, 7) = m), 0) as pengeluaran
          FROM months ORDER BY m ASC`
        )
        .all();

      const recentSales = db
        .prepare(
          `SELECT s.id, s.invoice_number, s.sale_date, s.total_amount, s.payment_method, s.status, u.name as cashier_name
           FROM sales s JOIN users u ON s.cashier_id = u.id ORDER BY s.id DESC LIMIT 5`
        )
        .all();

      const recentExpenses = db
        .prepare(
          `SELECT e.id, e.expense_number, e.expense_date, e.title, e.amount, ec.name as category_name
           FROM expenses e JOIN expense_categories ec ON e.category_id = ec.id ORDER BY e.id DESC LIMIT 5`
        )
        .all();

      const lowStockProducts = db
        .prepare(
          `SELECT id, sku, name, stock, min_stock, unit FROM products
           WHERE is_archived = 0 AND stock <= min_stock ORDER BY stock ASC LIMIT 8`
        )
        .all();

      const recentActivities = db
        .prepare(
          `SELECT a.id, a.action, a.entity_type, a.details, a.created_at, COALESCE(u.name, 'System') as user_name
           FROM activity_logs a LEFT JOIN users u ON a.user_id = u.id ORDER BY a.id DESC LIMIT 8`
        )
        .all();

      sendJson(res, 200, {
        month,
        cards: {
          total_types: prodStats.total_types,
          total_units: prodStats.total_units,
          low_stock_count: prodStats.low_stock_count,
          out_of_stock_count: prodStats.out_of_stock_count,
          omzet_hari_ini: omzetHariIni,
          omzet_bulan_ini: salesBulan.omzet,
          pengeluaran_bulan_ini: pengeluaranBulan,
          estimasi_laba_bersih: labaBersihEstimasi,
        },
        chart_monthly: chartMonthly,
        recent_sales: recentSales,
        recent_expenses: recentExpenses,
        low_stock_products: lowStockProducts,
        recent_activities: recentActivities,
      });
      return;
    }

    // ------------------------------------------------------------------------
    // C. DATA BARANG & KATEGORI
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/categories') {
      const rows = db.prepare('SELECT * FROM categories WHERE is_archived = 0 ORDER BY name ASC').all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/categories') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat menambah kategori.' });
        return;
      }
      const { name, description } = await parseBody(req);
      if (!name) {
        sendJson(res, 400, { error: 'Nama kategori wajib diisi.' });
        return;
      }
      const info = db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run(String(name).trim(), description || '');
      logActivity(user.id, 'CREATE_CATEGORY', 'categories', Number(info.lastInsertRowid), `Menambah kategori ${name}`);
      sendJson(res, 201, { message: 'Kategori berhasil ditambahkan.' });
      return;
    }

    const catDelMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (method === 'DELETE' && catDelMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat menghapus kategori.' });
        return;
      }
      const id = Number(catDelMatch[1]);
      const used = db.prepare('SELECT COUNT(*) as cnt FROM products WHERE category_id = ? AND is_archived = 0').get(id) as { cnt: number };
      if (used.cnt > 0) {
        sendJson(res, 400, { error: `Kategori tidak dapat dihapus karena sedang digunakan oleh ${used.cnt} barang.` });
        return;
      }
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      sendJson(res, 200, { message: 'Kategori berhasil dihapus.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/products') {
      const q = (urlObj.searchParams.get('q') || '').toLowerCase();
      const catId = urlObj.searchParams.get('category_id') || '';
      const status = urlObj.searchParams.get('status') || '';
      const includeArchived = urlObj.searchParams.get('archived') === '1';

      const rows = db
        .prepare(
          `SELECT p.*, COALESCE(c.name, '-') as category_name, (p.stock * p.buy_price) as inventory_value
           FROM products p LEFT JOIN categories c ON p.category_id = c.id
           WHERE p.is_archived = ?
           ORDER BY p.id DESC`
        )
        .all(includeArchived ? 1 : 0) as any[];

      const filtered = rows.filter((p) => {
        const matchQ = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
        const matchCat = !catId || String(p.category_id) === catId;
        let stockStatus = 'tersedia';
        if (p.stock === 0) stockStatus = 'habis';
        else if (p.stock <= p.min_stock) stockStatus = 'menipis';
        p.stock_status = stockStatus;
        const matchStatus = !status || stockStatus === status;
        return matchQ && matchCat && matchStatus;
      });

      sendJson(res, 200, { data: filtered });
      return;
    }

    if (method === 'POST' && pathname === '/api/products') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat menambah barang.' });
        return;
      }
      const b = await parseBody(req);
      if (!b.sku || !b.name) {
        sendJson(res, 400, { error: 'Kode SKU dan Nama Barang wajib diisi.' });
        return;
      }
      const stock = Number(b.stock) || 0;
      if (stock < 0) {
        sendJson(res, 400, { error: 'Stok awal tidak boleh negatif.' });
        return;
      }

      const dup = db.prepare('SELECT id FROM products WHERE sku = ?').get(String(b.sku).trim());
      if (dup) {
        sendJson(res, 400, { error: 'Kode SKU sudah terdaftar. Gunakan kode lain.' });
        return;
      }

      const newId = runInTransaction(() => {
        const info = db
          .prepare(
            `INSERT INTO products (sku, name, photo_url, category_id, unit, buy_price, sell_price, stock, min_stock)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            String(b.sku).trim(),
            String(b.name).trim(),
            b.photo_url || null,
            b.category_id ? Number(b.category_id) : null,
            b.unit || 'pcs',
            Math.round(Number(b.buy_price) || 0),
            Math.round(Number(b.sell_price) || 0),
            stock,
            Number(b.min_stock) || 5
          );
        const pid = Number(info.lastInsertRowid);
        if (stock > 0) {
          db.prepare(
            `INSERT INTO stock_movements (product_id, movement_type, stock_before, quantity_change, stock_after, reference_no, reason, user_id)
             VALUES (?, 'penyesuaian_admin', 0, ?, ?, 'INIT', 'Stok awal barang baru', ?)`
          ).run(pid, stock, stock, user.id);
        }
        logActivity(user.id, 'CREATE_PRODUCT', 'products', pid, `Menambah barang ${b.sku} - ${b.name} (stok: ${stock})`);
        return pid;
      });

      sendJson(res, 201, { message: 'Barang berhasil ditambahkan.', id: newId });
      return;
    }

    const prodMatch = pathname.match(/^\/api\/products\/(\d+)$/);
    if (method === 'PUT' && prodMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mengubah barang.' });
        return;
      }
      const id = Number(prodMatch[1]);
      const b = await parseBody(req);
      db.prepare(
        `UPDATE products SET name = ?, category_id = ?, unit = ?, buy_price = ?, sell_price = ?, min_stock = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(
        String(b.name).trim(),
        b.category_id ? Number(b.category_id) : null,
        b.unit || 'pcs',
        Math.round(Number(b.buy_price) || 0),
        Math.round(Number(b.sell_price) || 0),
        Number(b.min_stock) || 5,
        id
      );
      logActivity(user.id, 'UPDATE_PRODUCT', 'products', id, `Memperbarui barang ${b.name}`);
      sendJson(res, 200, { message: 'Barang berhasil diperbarui.' });
      return;
    }

    const prodArchMatch = pathname.match(/^\/api\/products\/(\d+)\/archive$/);
    if (method === 'PATCH' && prodArchMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak.' });
        return;
      }
      const id = Number(prodArchMatch[1]);
      db.prepare('UPDATE products SET is_archived = 1 WHERE id = ?').run(id);
      logActivity(user.id, 'ARCHIVE_PRODUCT', 'products', id, 'Mengarsipkan barang');
      sendJson(res, 200, { message: 'Barang berhasil diarsipkan.' });
      return;
    }

    const prodAdjMatch = pathname.match(/^\/api\/products\/(\d+)\/adjust-stock$/);
    if (method === 'POST' && prodAdjMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Penyesuaian stok manual hanya boleh dilakukan Admin.' });
        return;
      }
      const id = Number(prodAdjMatch[1]);
      const { new_stock, reason } = await parseBody(req);
      if (new_stock === undefined || Number(new_stock) < 0 || !reason) {
        sendJson(res, 400, { error: 'Stok baru (>= 0) dan alasan penyesuaian wajib diisi.' });
        return;
      }

      runInTransaction(() => {
        const prod = db.prepare('SELECT stock, name FROM products WHERE id = ?').get(id) as any;
        if (!prod) throw new Error('Barang tidak ditemukan');
        const next = Number(new_stock);
        const diff = next - prod.stock;
        db.prepare("UPDATE products SET stock = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(next, id);
        db.prepare(
          `INSERT INTO stock_movements (product_id, movement_type, stock_before, quantity_change, stock_after, reference_no, reason, user_id)
           VALUES (?, 'penyesuaian_admin', ?, ?, ?, 'ADJ', ?, ?)`
        ).run(id, prod.stock, diff, next, String(reason), user.id);
        logActivity(user.id, 'ADJUST_STOCK', 'products', id, `Penyesuaian stok ${prod.name}: ${prod.stock} -> ${next} (${reason})`);
      });
      sendJson(res, 200, { message: 'Stok berhasil disesuaikan.' });
      return;
    }

    // ------------------------------------------------------------------------
    // D. PEMASOK & PEMBELIAN STOK (BARANG MASUK)
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/suppliers') {
      const rows = db.prepare('SELECT * FROM suppliers WHERE is_archived = 0 ORDER BY name ASC').all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/suppliers') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak.' });
        return;
      }
      const b = await parseBody(req);
      if (!b.name) {
        sendJson(res, 400, { error: 'Nama pemasok wajib diisi.' });
        return;
      }
      db.prepare('INSERT INTO suppliers (name, phone, address, email, notes) VALUES (?, ?, ?, ?, ?)').run(
        String(b.name).trim(),
        b.phone || '',
        b.address || '',
        b.email || '',
        b.notes || ''
      );
      sendJson(res, 201, { message: 'Pemasok berhasil ditambahkan.' });
      return;
    }

    const supMatch = pathname.match(/^\/api\/suppliers\/(\d+)$/);
    if (method === 'PUT' && supMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mengedit pemasok.' });
        return;
      }
      const id = Number(supMatch[1]);
      const b = await parseBody(req);
      if (!b.name) {
        sendJson(res, 400, { error: 'Nama pemasok wajib diisi.' });
        return;
      }
      db.prepare('UPDATE suppliers SET name = ?, phone = ?, address = ?, email = ?, notes = ? WHERE id = ?').run(
        String(b.name).trim(),
        b.phone || '',
        b.address || '',
        b.email || '',
        b.notes || '',
        id
      );
      logActivity(user.id, 'UPDATE_SUPPLIER', 'suppliers', id, `Memperbarui data pemasok ${b.name}`);
      sendJson(res, 200, { message: 'Data pemasok berhasil diperbarui.' });
      return;
    }

    const supArchMatch = pathname.match(/^\/api\/suppliers\/(\d+)\/archive$/);
    if (method === 'PATCH' && supArchMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak.' });
        return;
      }
      const id = Number(supArchMatch[1]);
      db.prepare('UPDATE suppliers SET is_archived = 1 WHERE id = ?').run(id);
      logActivity(user.id, 'ARCHIVE_SUPPLIER', 'suppliers', id, 'Mengarsipkan pemasok');
      sendJson(res, 200, { message: 'Pemasok berhasil diarsipkan.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/purchases') {
      const rows = db
        .prepare(
          `SELECT p.*, u.name as user_name FROM purchases p JOIN users u ON p.user_id = u.id ORDER BY p.id DESC LIMIT 100`
        )
        .all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/purchases') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mencatat pembelian stok.' });
        return;
      }
      const b = await parseBody(req);
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length === 0) {
        sendJson(res, 400, { error: 'Pilih minimal 1 barang untuk pembelian.' });
        return;
      }

      const invoiceNo = genInvoice('PB');
      const purchaseDate = b.purchase_date || todayISO();
      const discount = Math.round(Number(b.discount) || 0);
      const extraCost = Math.round(Number(b.extra_cost) || 0);

      const result = runInTransaction(() => {
        let itemsTotal = 0;
        for (const it of items) {
          const qty = Number(it.quantity);
          const price = Math.round(Number(it.buy_price));
          if (qty <= 0 || price < 0) throw new Error('Kuantitas atau harga beli tidak valid.');
          itemsTotal += qty * price;
        }
        const totalAmount = Math.max(0, itemsTotal - discount + extraCost);

        const pInfo = db
          .prepare(
            `INSERT INTO purchases (invoice_number, purchase_date, supplier_id, supplier_name, discount, extra_cost, total_amount, payment_status, notes, user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            invoiceNo,
            purchaseDate,
            b.supplier_id ? Number(b.supplier_id) : null,
            b.supplier_name || 'Pemasok Umum',
            discount,
            extraCost,
            totalAmount,
            b.payment_status || 'lunas',
            b.notes || '',
            user.id
          );
        const purchaseId = Number(pInfo.lastInsertRowid);

        for (const it of items) {
          const pid = Number(it.product_id);
          const qty = Number(it.quantity);
          const price = Math.round(Number(it.buy_price));
          const prod = db.prepare('SELECT stock, name FROM products WHERE id = ?').get(pid) as any;
          if (!prod) throw new Error('Barang tidak ditemukan.');

          const nextStock = prod.stock + qty;
          db.prepare(
            'INSERT INTO purchase_items (purchase_id, product_id, quantity, buy_price, subtotal) VALUES (?, ?, ?, ?, ?)'
          ).run(purchaseId, pid, qty, price, qty * price);

          // Update stok & harga beli terbaru
          db.prepare(
            "UPDATE products SET stock = ?, buy_price = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
          ).run(nextStock, price, pid);

          db.prepare(
            `INSERT INTO stock_movements (product_id, movement_type, stock_before, quantity_change, stock_after, reference_no, reason, user_id)
             VALUES (?, 'masuk_pembelian', ?, ?, ?, ?, ?, ?)`
          ).run(pid, prod.stock, qty, nextStock, invoiceNo, `Pembelian dari ${b.supplier_name || 'Pemasok'}`, user.id);
        }

        logActivity(user.id, 'CREATE_PURCHASE', 'purchases', purchaseId, `Pembelian ${invoiceNo} senilai Rp${totalAmount}`);
        return { id: purchaseId, invoice_number: invoiceNo, total_amount: totalAmount };
      });

      sendJson(res, 201, { message: 'Pembelian stok berhasil disimpan dan stok bertambah.', data: result });
      return;
    }

    // ------------------------------------------------------------------------
    // E. PENJUALAN / KASIR & RETUR
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/sales') {
      const rows = db
        .prepare(
          `SELECT s.*, u.name as cashier_name FROM sales s JOIN users u ON s.cashier_id = u.id ORDER BY s.id DESC LIMIT 100`
        )
        .all() as any[];

      for (const s of rows) {
        s.items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(s.id);
      }
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/sales') {
      const b = await parseBody(req);
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length === 0) {
        sendJson(res, 400, { error: 'Keranjang belanja masih kosong.' });
        return;
      }

      const invoiceNo = genInvoice('TRX');
      const saleDate = b.sale_date || todayISO();
      const discount = Math.round(Number(b.discount) || 0);
      const tax = Math.round(Number(b.tax) || 0);
      const paidAmount = Math.round(Number(b.paid_amount) || 0);

      const saleResult = runInTransaction(() => {
        let subtotal = 0;
        const resolvedItems: any[] = [];

        for (const it of items) {
          const pid = Number(it.product_id);
          const qty = Number(it.quantity);
          if (qty <= 0) throw new Error('Kuantitas barang harus lebih dari 0.');

          const prod = db.prepare('SELECT id, name, stock, buy_price, sell_price FROM products WHERE id = ?').get(pid) as any;
          if (!prod) throw new Error('Barang tidak ditemukan.');
          if (prod.stock < qty) {
            throw new Error(`Stok "${prod.name}" tidak mencukupi! Tersedia: ${prod.stock}, diminta: ${qty}.`);
          }

          const itemSub = qty * prod.sell_price;
          subtotal += itemSub;
          resolvedItems.push({ prod, qty, itemSub });
        }

        const totalAmount = Math.max(0, subtotal - discount + tax);
        if (paidAmount < totalAmount) {
          throw new Error(`Uang diterima (Rp${paidAmount}) kurang dari total belanja (Rp${totalAmount}).`);
        }
        const changeAmount = paidAmount - totalAmount;

        const sInfo = db
          .prepare(
            `INSERT INTO sales (invoice_number, sale_date, cashier_id, subtotal, discount, tax, total_amount, paid_amount, change_amount, payment_method, status, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'selesai', ?)`
          )
          .run(
            invoiceNo,
            saleDate,
            user.id,
            subtotal,
            discount,
            tax,
            totalAmount,
            paidAmount,
            changeAmount,
            b.payment_method || 'tunai',
            b.notes || ''
          );
        const saleId = Number(sInfo.lastInsertRowid);

        for (const { prod, qty, itemSub } of resolvedItems) {
          const nextStock = prod.stock - qty;
          db.prepare(
            `INSERT INTO sale_items (sale_id, product_id, product_name, quantity, buy_price_at_sale, sell_price, discount, subtotal)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
          ).run(saleId, prod.id, prod.name, qty, prod.buy_price, prod.sell_price, itemSub);

          db.prepare("UPDATE products SET stock = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(nextStock, prod.id);

          db.prepare(
            `INSERT INTO stock_movements (product_id, movement_type, stock_before, quantity_change, stock_after, reference_no, reason, user_id)
             VALUES (?, 'keluar_penjualan', ?, ?, ?, ?, 'Penjualan kasir', ?)`
          ).run(prod.id, prod.stock, -qty, nextStock, invoiceNo, user.id);
        }

        logActivity(user.id, 'CREATE_SALE', 'sales', saleId, `Penjualan ${invoiceNo} senilai Rp${totalAmount}`);
        return {
          id: saleId,
          invoice_number: invoiceNo,
          sale_date: saleDate,
          total_amount: totalAmount,
          paid_amount: paidAmount,
          change_amount: changeAmount,
        };
      });

      sendJson(res, 201, { message: 'Transaksi penjualan berhasil disimpan.', data: saleResult });
      return;
    }

    const saleReturnMatch = pathname.match(/^\/api\/sales\/(\d+)\/return$/);
    if (method === 'POST' && saleReturnMatch) {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Pembatalan atau retur transaksi hanya boleh dilakukan Admin.' });
        return;
      }
      const saleId = Number(saleReturnMatch[1]);
      const { return_type, reason } = await parseBody(req);
      if (!reason) {
        sendJson(res, 400, { error: 'Alasan pembatalan/retur wajib diisi.' });
        return;
      }

      const retType = return_type === 'pembatalan' ? 'pembatalan' : 'retur';
      const retNo = genInvoice('RET');

      runInTransaction(() => {
        const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as any;
        if (!sale) throw new Error('Transaksi tidak ditemukan.');
        if (sale.status !== 'selesai') throw new Error('Transaksi ini sudah pernah dibatalkan atau diretur.');

        const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId) as any[];
        for (const it of items) {
          const prod = db.prepare('SELECT stock FROM products WHERE id = ?').get(it.product_id) as any;
          const nextStock = prod.stock + it.quantity;
          db.prepare("UPDATE products SET stock = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(nextStock, it.product_id);
          db.prepare(
            `INSERT INTO stock_movements (product_id, movement_type, stock_before, quantity_change, stock_after, reference_no, reason, user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(it.product_id, retType, prod.stock, it.quantity, nextStock, retNo, `${retType.toUpperCase()} ${sale.invoice_number}: ${reason}`, user.id);
        }

        const newStatus = retType === 'pembatalan' ? 'dibatalkan' : 'diretur';
        db.prepare('UPDATE sales SET status = ? WHERE id = ?').run(newStatus, saleId);
        db.prepare(
          'INSERT INTO returns (return_number, sale_id, return_type, refund_amount, reason, user_id) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(retNo, saleId, retType, sale.total_amount, String(reason), user.id);

        logActivity(user.id, 'RETURN_SALE', 'sales', saleId, `${retType.toUpperCase()} transaksi ${sale.invoice_number}: ${reason}`);
      });

      sendJson(res, 200, { message: `Transaksi berhasil diproses sebagai ${retType} dan stok telah dikembalikan.` });
      return;
    }

    // ------------------------------------------------------------------------
    // F. PENGELUARAN OPERASIONAL TOKO
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/expense-categories') {
      const rows = db.prepare('SELECT * FROM expense_categories ORDER BY id ASC').all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'GET' && pathname === '/api/expenses') {
      const rows = db
        .prepare(
          `SELECT e.*, ec.name as category_name, u.name as user_name
           FROM expenses e
           JOIN expense_categories ec ON e.category_id = ec.id
           JOIN users u ON e.user_id = u.id
           ORDER BY e.id DESC LIMIT 100`
        )
        .all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/expenses') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mencatat pengeluaran toko.' });
        return;
      }
      const b = await parseBody(req);
      if (!b.title || !b.category_id || Number(b.amount) < 0) {
        sendJson(res, 400, { error: 'Deskripsi, kategori, dan jumlah biaya wajib diisi.' });
        return;
      }
      const expNo = genInvoice('EXP');
      const amount = Math.round(Number(b.amount));
      const info = db
        .prepare(
          `INSERT INTO expenses (expense_number, expense_date, category_id, title, amount, payment_method, recipient, notes, user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          expNo,
          b.expense_date || todayISO(),
          Number(b.category_id),
          String(b.title).trim(),
          amount,
          b.payment_method || 'tunai',
          b.recipient || '',
          b.notes || '',
          user.id
        );
      logActivity(user.id, 'CREATE_EXPENSE', 'expenses', Number(info.lastInsertRowid), `Pengeluaran ${expNo} (${b.title}) Rp${amount}`);
      sendJson(res, 201, { message: 'Pengeluaran operasional berhasil dicatat.' });
      return;
    }

    // ------------------------------------------------------------------------
    // G & H. LAPORAN OMZET & LAPORAN KEUANGAN (LABA BERSIH)
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/reports/omzet') {
      const month = urlObj.searchParams.get('month') || currentMonthPrefix();
      const paymentMethod = urlObj.searchParams.get('payment_method') || '';

      let where = "status = 'selesai' AND substr(sale_date, 1, 7) = ?";
      const params: any[] = [month];
      if (paymentMethod) {
        where += ' AND payment_method = ?';
        params.push(paymentMethod);
      }

      const summary = db
        .prepare(
          `SELECT
            COUNT(*) as total_transaksi,
            COALESCE(SUM(total_amount), 0) as omzet_bulan,
            COALESCE(AVG(total_amount), 0) as rata_rata_transaksi
           FROM sales WHERE ${where}`
        )
        .get(...params) as any;

      const totalQty = (
        db
          .prepare(
            `SELECT COALESCE(SUM(si.quantity), 0) as qty
             FROM sale_items si JOIN sales s ON si.sale_id = s.id
             WHERE s.${where}`
          )
          .get(...params) as any
      ).qty;

      const topProducts = db
        .prepare(
          `SELECT si.product_name, SUM(si.quantity) as total_qty, SUM(si.subtotal) as total_sales
           FROM sale_items si JOIN sales s ON si.sale_id = s.id
           WHERE s.${where}
           GROUP BY si.product_id, si.product_name
           ORDER BY total_qty DESC LIMIT 5`
        )
        .all(...params);

      const transactions = db
        .prepare(
          `SELECT s.*, u.name as cashier_name FROM sales s JOIN users u ON s.cashier_id = u.id
           WHERE s.${where} ORDER BY s.id DESC`
        )
        .all(...params);

      sendJson(res, 200, {
        month,
        summary: {
          ...summary,
          jumlah_barang_terjual: totalQty,
        },
        top_products: topProducts,
        transactions,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/reports/keuangan') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Laporan keuangan hanya dapat dilihat oleh Admin/Pemilik.' });
        return;
      }
      const month = urlObj.searchParams.get('month') || currentMonthPrefix();

      const omzetBersih = (
        db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM sales WHERE status = 'selesai' AND substr(sale_date, 1, 7) = ?")
          .get(month) as any
      ).total;

      const hpp = (
        db
          .prepare(
            `SELECT COALESCE(SUM(si.quantity * si.buy_price_at_sale), 0) as total
             FROM sale_items si JOIN sales s ON si.sale_id = s.id
             WHERE s.status = 'selesai' AND substr(s.sale_date, 1, 7) = ?`
          )
          .get(month) as any
      ).total;

      const pembelianStok = (
        db
          .prepare('SELECT COALESCE(SUM(total_amount), 0) as total FROM purchases WHERE substr(purchase_date, 1, 7) = ?')
          .get(month) as any
      ).total;

      const pengeluaranOperasional = (
        db
          .prepare('SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE substr(expense_date, 1, 7) = ?')
          .get(month) as any
      ).total;

      const labaKotor = omzetBersih - hpp;
      const labaBersihEstimasi = labaKotor - pengeluaranOperasional;
      const totalArusKasKeluar = pembelianStok + pengeluaranOperasional;

      sendJson(res, 200, {
        month,
        ringkasan: {
          omzet_bersih: omzetBersih,
          hpp_cogs: hpp,
          laba_kotor: labaKotor,
          pengeluaran_operasional: pengeluaranOperasional,
          estimasi_laba_bersih: labaBersihEstimasi,
          pembelian_stok: pembelianStok,
          total_arus_kas_keluar: totalArusKasKeluar,
        },
      });
      return;
    }

    // ------------------------------------------------------------------------
    // I. RIWAYAT STOK (KARTU STOK)
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/stock-movements') {
      const rows = db
        .prepare(
          `SELECT sm.*, p.sku, p.name as product_name, u.name as user_name
           FROM stock_movements sm
           JOIN products p ON sm.product_id = p.id
           JOIN users u ON sm.user_id = u.id
           ORDER BY sm.id DESC LIMIT 150`
        )
        .all();
      sendJson(res, 200, { data: rows });
      return;
    }

    // ------------------------------------------------------------------------
    // J & M. PENGGUNA, PENGATURAN TOKO, & BACKUP
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/users') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mengelola pengguna.' });
        return;
      }
      const rows = db
        .prepare(
          `SELECT u.id, u.name, u.username, u.email, u.is_active, u.created_at, r.name as role
           FROM users u JOIN roles r ON u.role_id = r.id ORDER BY u.id ASC`
        )
        .all();
      sendJson(res, 200, { data: rows });
      return;
    }

    if (method === 'POST' && pathname === '/api/users') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak.' });
        return;
      }
      const b = await parseBody(req);
      if (!b.name || !b.username || !b.email || !b.password) {
        sendJson(res, 400, { error: 'Semua field pengguna wajib diisi.' });
        return;
      }
      const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(b.role === 'admin' ? 'admin' : 'kasir') as { id: number };
      db.prepare('INSERT INTO users (name, username, email, password_hash, role_id) VALUES (?, ?, ?, ?, ?)').run(
        String(b.name).trim(),
        String(b.username).trim(),
        String(b.email).trim(),
        hashPassword(String(b.password)),
        roleRow.id
      );
      sendJson(res, 201, { message: 'Pengguna berhasil ditambahkan.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/settings') {
      const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
      const obj: Record<string, string> = {};
      for (const r of rows) obj[r.key] = r.value;
      sendJson(res, 200, { data: obj });
      return;
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak. Hanya Admin yang dapat mengubah pengaturan toko.' });
        return;
      }
      const b = await parseBody(req);
      const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
      for (const [k, v] of Object.entries(b)) {
        stmt.run(k, String(v));
      }
      logActivity(user.id, 'UPDATE_SETTINGS', 'settings', null, 'Memperbarui pengaturan toko');
      sendJson(res, 200, { message: 'Pengaturan toko berhasil disimpan.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/backup') {
      if (user.role !== 'admin') {
        sendJson(res, 403, { error: 'Akses ditolak.' });
        return;
      }
      const fileBuf = fs.readFileSync(DB_PATH);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="backup-toko-${todayISO()}.db"`,
      });
      res.end(fileBuf);
      return;
    }

    sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
  } catch (err: any) {
    sendJson(res, 400, { error: err.message || 'Terjadi kesalahan pada server.' });
  }
}

export function startTokoServer(port = PORT): Promise<http.Server> {
  initDatabase();
  const server = http.createServer((req, res) => {
    handleRequest(req, res);
  });

  return new Promise((resolve) => {
    server.listen(port, '0.0.0.0', () => {
      console.log('==================================================================');
      console.log('🏪 APLIKASI MANAJEMEN INVENTARIS, PENJUALAN & OMZET TOKO AKTIF');
      console.log(`   ➜ Lokal : http://localhost:${port}`);
      const nets = os.networkInterfaces();
      for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
          if (net.family === 'IPv4' && !net.internal) {
            console.log(`   ➜ LAN   : http://${net.address}:${port}`);
          }
        }
      }
      console.log(`   ➜ DB    : ${DB_PATH}`);
      console.log('==================================================================');
      resolve(server);
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startTokoServer();
}
