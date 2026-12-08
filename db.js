const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
require('dotenv').config();

const dbFile = process.env.DATABASE_FILE || './data/supermercado.sqlite';
const absolute = path.resolve(dbFile);
fs.mkdirSync(path.dirname(absolute), { recursive: true });
const db = new Database(absolute);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE,
 full_name TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('FISCAL','FUNCIONARIO')),
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 barcode TEXT UNIQUE,
 internal_code TEXT UNIQUE,
 name TEXT NOT NULL,
 category TEXT DEFAULT '',
 unit TEXT NOT NULL DEFAULT 'UN',
 cost_cents INTEGER NOT NULL DEFAULT 0,
 price_cents INTEGER NOT NULL,
 stock REAL NOT NULL DEFAULT 0,
 min_stock REAL NOT NULL DEFAULT 0,
 ncm TEXT DEFAULT '',
 cest TEXT DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS cash_sessions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 operator_id INTEGER NOT NULL REFERENCES users(id),
 opening_cents INTEGER NOT NULL,
 opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 closing_cents INTEGER,
 expected_cents INTEGER,
 difference_cents INTEGER,
 status TEXT NOT NULL DEFAULT 'OPEN'
);
CREATE TABLE IF NOT EXISTS sales (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 cash_id INTEGER REFERENCES cash_sessions(id),
 operator_id INTEGER NOT NULL REFERENCES users(id),
 total_cents INTEGER NOT NULL,
 payment_summary TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 status TEXT NOT NULL DEFAULT 'COMPLETED'
);
CREATE TABLE IF NOT EXISTS sale_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sale_id INTEGER NOT NULL REFERENCES sales(id),
 product_id INTEGER NOT NULL REFERENCES products(id),
 product_name TEXT NOT NULL,
 barcode TEXT,
 quantity REAL NOT NULL,
 unit_price_cents INTEGER NOT NULL,
 total_cents INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sale_id INTEGER NOT NULL REFERENCES sales(id),
 method TEXT NOT NULL,
 amount_cents INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cash_movements (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 cash_id INTEGER NOT NULL REFERENCES cash_sessions(id),
 user_id INTEGER NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('SANGRIA','SUPRIMENTO')),
 amount_cents INTEGER NOT NULL,
 reason TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS authorizations (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 requester_id INTEGER NOT NULL REFERENCES users(id),
 fiscal_id INTEGER NOT NULL REFERENCES users(id),
 operation TEXT NOT NULL,
 reason TEXT NOT NULL,
 approved INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS audit_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER REFERENCES users(id),
 action TEXT NOT NULL,
 details TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL
);
`);
module.exports = db;
