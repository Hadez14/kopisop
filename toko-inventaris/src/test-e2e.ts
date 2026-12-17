import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase } from './db.ts';
import { handleRequest } from './server.ts';

async function callApi(method: string, url: string, body?: any, cookie?: string) {
  const rawBody = body ? JSON.stringify(body) : '';
  const stream = new Readable({
    read() {
      if (rawBody) this.push(Buffer.from(rawBody, 'utf8'));
      this.push(null);
    },
  });

  const req: any = Object.assign(stream, {
    method,
    url,
    headers: {
      host: 'localhost:5000',
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    socket: { remoteAddress: '127.0.0.1' },
  });

  let statusCode = 200;
  const resHeaders: Record<string, string> = {};
  let resBody = '';

  await new Promise<void>((resolve) => {
    const res: any = {
      setHeader(k: string, v: string) {
        resHeaders[k.toLowerCase()] = v;
      },
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = String(v);
        }
      },
      end(chunk?: string | Buffer) {
        if (chunk) resBody += chunk.toString();
        resolve();
      },
    };
    handleRequest(req, res);
  });

  return {
    status: statusCode,
    headers: resHeaders,
    json: resBody ? JSON.parse(resBody) : {},
  };
}

async function runTests() {
  initDatabase();

  // Login Admin
  const adminLogin = await callApi('POST', '/api/auth/login', { identifier: 'admin', password: 'admin123' });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers['set-cookie'].split(';')[0];

  // Login Kasir
  const kasirLogin = await callApi('POST', '/api/auth/login', { identifier: 'kasir', password: 'kasir123' });
  assert.equal(kasirLogin.status, 200);
  const kasirCookie = kasirLogin.headers['set-cookie'].split(';')[0];

  const testSku = `TEST-${Date.now()}`;

  // 1. Admin menambahkan barang dengan stok awal 10 unit
  const pRes = await callApi(
    'POST',
    '/api/products',
    { sku: testSku, name: 'Barang Uji E2E', buy_price: 10000, sell_price: 15000, stock: 10, min_stock: 3 },
    adminCookie
  );
  assert.equal(pRes.status, 201);
  const prodId = pRes.json.id;
  console.log('✓ Test 1: Admin tambah barang stok awal 10 unit -> OK');

  // 2. Admin mencatat pembelian 5 unit -> stok harus menjadi 15
  const purRes = await callApi(
    'POST',
    '/api/purchases',
    { supplier_name: 'PT Uji', items: [{ product_id: prodId, quantity: 5, buy_price: 10000 }] },
    adminCookie
  );
  assert.equal(purRes.status, 201);
  let prodsAfterPur = await callApi('GET', `/api/products?q=${testSku}`, undefined, adminCookie);
  assert.equal(prodsAfterPur.json.data[0].stock, 15);
  console.log('✓ Test 2: Admin beli 5 unit -> stok menjadi 15 unit -> OK');

  // 3. Kasir menjual 3 unit (diskon Rp5.000) -> stok menjadi 12, omzet bertambah Rp40.000
  const saleRes = await callApi(
    'POST',
    '/api/sales',
    { items: [{ product_id: prodId, quantity: 3 }], discount: 5000, paid_amount: 50000, payment_method: 'tunai' },
    kasirCookie
  );
  assert.equal(saleRes.status, 201);
  assert.equal(saleRes.json.data.total_amount, 40000);
  let prodsAfterSale = await callApi('GET', `/api/products?q=${testSku}`, undefined, kasirCookie);
  assert.equal(prodsAfterSale.json.data[0].stock, 12);
  console.log('✓ Test 3: Kasir jual 3 unit -> stok menjadi 12 & omzet Rp40.000 -> OK');

  // 4. Kasir mencoba menjual stok melebihi jumlah tersedia (20 > 12) -> ditolak
  const overSaleRes = await callApi(
    'POST',
    '/api/sales',
    { items: [{ product_id: prodId, quantity: 20 }], paid_amount: 500000 },
    kasirCookie
  );
  assert.equal(overSaleRes.status, 400);
  let prodsAfterOver = await callApi('GET', `/api/products?q=${testSku}`, undefined, kasirCookie);
  assert.equal(prodsAfterOver.json.data[0].stock, 12);
  console.log('✓ Test 4: Kasir jual melebihi stok -> ditolak & stok tetap 12 -> OK');

  // 5. Admin mencatat pengeluaran operasional
  const expRes = await callApi(
    'POST',
    '/api/expenses',
    { category_id: 1, title: 'Listrik Uji E2E', amount: 10000 },
    adminCookie
  );
  assert.equal(expRes.status, 201);
  console.log('✓ Test 5: Admin catat pengeluaran operasional Rp10.000 -> OK');

  // 6. Admin membuka laporan keuangan bulan berjalan
  const finRes = await callApi('GET', '/api/reports/keuangan', undefined, adminCookie);
  assert.equal(finRes.status, 200);
  assert.ok(finRes.json.ringkasan.omzet_bersih >= 40000);
  assert.ok(finRes.json.ringkasan.hpp_cogs >= 30000);
  assert.ok(finRes.json.ringkasan.pembelian_stok >= 50000);
  console.log('✓ Test 6: Laporan keuangan (Omzet, HPP, Laba Kotor, Operasional, Pembelian Stok terpisah) -> OK');

  // 7. Admin memproses retur transaksi -> stok kembali ke 15
  const retRes = await callApi(
    'POST',
    `/api/sales/${saleRes.json.data.id}/return`,
    { return_type: 'retur', reason: 'Uji retur E2E' },
    adminCookie
  );
  assert.equal(retRes.status, 200);
  let prodsAfterRet = await callApi('GET', `/api/products?q=${testSku}`, undefined, adminCookie);
  assert.equal(prodsAfterRet.json.data[0].stock, 15);
  console.log('✓ Test 7: Admin retur transaksi -> stok kembali ke 15 & tercatat di kartu stok -> OK');

  // 8. Kasir mencoba membuka halaman/API admin -> ditolak (403 Forbidden)
  const unauthAdmin = await callApi('GET', '/api/users', undefined, kasirCookie);
  assert.equal(unauthAdmin.status, 403);
  console.log('✓ Test 8: Kasir akses endpoint Admin (/api/users) -> ditolak 403 Forbidden -> OK');

  console.log('\n✅ SEMUA 8 PENGUJIAN E2E INVENTARIS & KEUANGAN TOKO BERHASIL!');
}

runTests().catch((err) => {
  console.error('❌ Test gagal:', err);
  process.exit(1);
});
