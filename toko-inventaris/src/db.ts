import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'toko.db');
export const db = new DatabaseSync(DB_PATH);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function initDatabase() {
  const schemaSql = fs.readFileSync(path.join(ROOT_DIR, 'schema.sql'), 'utf8');
  db.exec(schemaSql);

  // Seed default roles
  const roleCount = db.prepare('SELECT COUNT(*) as cnt FROM roles').get() as { cnt: number };
  if (roleCount.cnt === 0) {
    db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run('admin', 'Pemilik / Administrator Toko');
    db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run('kasir', 'Kasir / Staff Penjualan');
  }

  // Seed default settings
  const settingsCount = db.prepare('SELECT COUNT(*) as cnt FROM settings').get() as { cnt: number };
  if (settingsCount.cnt === 0) {
    const defaults: Record<string, string> = {
      store_name: 'Kopi Senja Nusantara',
      store_address: 'Jl. Kemang Raya No. 18, Jakarta',
      store_phone: '0812-8899-7766',
      currency: 'IDR',
      tax_percent: '0',
      default_min_stock: '8',
      receipt_footer: 'Terima kasih sudah ngopi di Kopi Senja Nusantara!',
    };
    const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaults)) {
      stmt.run(k, v);
    }
  }

  // Seed default expense categories
  const expCatCount = db.prepare('SELECT COUNT(*) as cnt FROM expense_categories').get() as { cnt: number };
  if (expCatCount.cnt === 0) {
    const cats = [
      'Listrik',
      'Air',
      'Internet',
      'Sewa Tempat',
      'Gaji Karyawan',
      'Transportasi',
      'Perawatan/Perbaikan',
      'Perlengkapan Toko',
      'Biaya Operasional Lainnya',
    ];
    const stmt = db.prepare('INSERT INTO expense_categories (name) VALUES (?)');
    for (const c of cats) stmt.run(c);
  }

  // Seed demo users (admin & kasir) if empty
  const userCount = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (userCount.cnt === 0) {
    const adminRole = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get() as { id: number };
    const kasirRole = db.prepare("SELECT id FROM roles WHERE name = 'kasir'").get() as { id: number };

    db.prepare('INSERT INTO users (name, username, email, password_hash, role_id) VALUES (?, ?, ?, ?, ?)').run(
      'Pemilik Coffee Shop (Admin)',
      'admin',
      'admin@kopisenja.id',
      hashPassword('admin123'),
      adminRole.id
    );
    db.prepare('INSERT INTO users (name, username, email, password_hash, role_id) VALUES (?, ?, ?, ?, ?)').run(
      'Barista / Kasir',
      'kasir',
      'kasir@kopisenja.id',
      hashPassword('kasir123'),
      kasirRole.id
    );
  }

  // Seed sample categories, suppliers, and products if empty (optional demo)
  if (process.env.SEED_DEMO !== 'false') {
    const catCount = db.prepare('SELECT COUNT(*) as cnt FROM categories').get() as { cnt: number };
    if (catCount.cnt === 0) {
      db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run('Coffee', 'Espresso, Americano, Kopi Susu, Manual Brew');
      db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run('Non-Coffee', 'Matcha, Chocolate, Tea, Mocktail');
      db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run('Pastry & Snack', 'Croissant, Cake, Toast, Kentang Goreng');
      db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run('Biji Kopi & Bahan Baku', 'Roasted Beans, Susu UHT, Sirup');
    }

    const supCount = db.prepare('SELECT COUNT(*) as cnt FROM suppliers').get() as { cnt: number };
    if (supCount.cnt === 0) {
      db.prepare('INSERT INTO suppliers (name, phone, address, email) VALUES (?, ?, ?, ?)').run(
        'Roastery Kopi Nusantara',
        '021-7788123',
        'Jl. Cipete Raya No. 10, Jakarta',
        'order@roasterynusantara.id'
      );
      db.prepare('INSERT INTO suppliers (name, phone, address, email) VALUES (?, ?, ?, ?)').run(
        'PT Susu Segar Jaya',
        '021-7788990',
        'Jl. Raya Bogor KM 22, Jakarta',
        'sales@sususegar.co.id'
      );
      db.prepare('INSERT INTO suppliers (name, phone, address, email) VALUES (?, ?, ?, ?)').run(
        'Bakery Artisan Jakarta',
        '021-7788456',
        'Jl. Senopati No. 5, Jakarta',
        'supply@bakeryartisan.id'
      );
    }

    const prodCount = db.prepare('SELECT COUNT(*) as cnt FROM products').get() as { cnt: number };
    if (prodCount.cnt === 0) {
      db.prepare(
        'INSERT INTO products (sku, name, category_id, unit, buy_price, sell_price, stock, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('KOPI-001', 'Kopi Susu Gula Aren', 1, 'cup', 9000, 22000, 45, 10);
      db.prepare(
        'INSERT INTO products (sku, name, category_id, unit, buy_price, sell_price, stock, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('KOPI-002', 'Americano Iced', 1, 'cup', 6000, 18000, 40, 10);
      db.prepare(
        'INSERT INTO products (sku, name, category_id, unit, buy_price, sell_price, stock, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('KOPI-003', 'Matcha Latte', 2, 'cup', 11000, 26000, 25, 8);
      db.prepare(
        'INSERT INTO products (sku, name, category_id, unit, buy_price, sell_price, stock, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('SNK-001', 'Butter Croissant', 3, 'pcs', 12000, 25000, 6, 8);
      db.prepare(
        'INSERT INTO products (sku, name, category_id, unit, buy_price, sell_price, stock, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('BHN-001', 'Biji Kopi Arabica Gayo 1kg', 4, 'pack', 145000, 195000, 12, 3);
    }
  }
}
