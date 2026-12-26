import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DbInstance = Database.Database;

let defaultDb: DbInstance | null = null;

export function getResolvedDbPath(dbFilePath?: string): string {
  return (
    dbFilePath ??
    process.env.DB_PATH ??
    path.resolve(process.cwd(), 'data', 'spendguard.db')
  );
}

export function createDatabase(dbFilePath?: string): DbInstance {
  const resolvedPath = getResolvedDbPath(dbFilePath);

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');

  initializeSchema(db);
  return db;
}

export function getDb(): DbInstance {
  if (!defaultDb) {
    defaultDb = createDatabase();
  }
  return defaultDb;
}

export function setDbForTesting(db: DbInstance): void {
  defaultDb = db;
}

export function initializeSchema(db: DbInstance): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      is_owner INTEGER NOT NULL DEFAULT 0,
      webhook_key TEXT NOT NULL UNIQUE,
      telegram_chat_id TEXT UNIQUE,
      telegram_link_code TEXT,
      telegram_link_expires_at TEXT,
      gemini_api_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('PERSONAL', 'BUSINESS', 'CUSTODIAL')),
      is_default INTEGER NOT NULL DEFAULT 0,
      monthly_income_vnd INTEGER NOT NULL DEFAULT 20000000,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('BANK', 'EWALLET', 'CASH', 'CREDIT')),
      institution_id TEXT,
      account_number_hint TEXT,
      balance_vnd INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('EXPENSE', 'INCOME')),
      icon TEXT NOT NULL,
      color TEXT NOT NULL,
      monthly_budget_vnd INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      type TEXT NOT NULL CHECK(type IN ('EXPENSE', 'INCOME', 'TRANSFER')),
      amount_vnd INTEGER NOT NULL CHECK(amount_vnd >= 0),
      net_amount_vnd INTEGER NOT NULL CHECK(net_amount_vnd >= 0),
      counterparty TEXT,
      counterparty_account TEXT,
      note TEXT,
      raw_source_text TEXT,
      source TEXT NOT NULL CHECK(source IN ('WEBHOOK', 'TELEGRAM', 'NLP', 'MANUAL', 'RECONCILE', 'DEMO')),
      confidence REAL NOT NULL DEFAULT 1.0,
      review_status TEXT NOT NULL CHECK(review_status IN ('CONFIRMED', 'NEEDS_REVIEW', 'IGNORED')),
      transfer_pair_id TEXT,
      is_reimbursable INTEGER NOT NULL DEFAULT 0,
      expected_self_share_vnd INTEGER,
      occurred_at TEXT NOT NULL,
      dedup_hash TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, dedup_hash)
    );

    CREATE TABLE IF NOT EXISTS reimbursement_links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expense_tx_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      refund_tx_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      allocated_vnd INTEGER NOT NULL CHECK(allocated_vnd > 0),
      created_at TEXT NOT NULL,
      UNIQUE(expense_tx_id, refund_tx_id)
    );

    CREATE TABLE IF NOT EXISTS auto_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      pattern_keyword TEXT,
      counterparty_account TEXT,
      hour_start INTEGER,
      hour_end INTEGER,
      min_amount_vnd INTEGER,
      max_amount_vnd INTEGER,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      hit_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS commitments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('FIXED_SAVING', 'FIXED_BILL', 'SINKING_FUND')),
      name TEXT NOT NULL,
      target_amount_vnd INTEGER NOT NULL,
      accumulated_vnd INTEGER NOT NULL DEFAULT 0,
      monthly_slice_vnd INTEGER NOT NULL,
      due_day_of_month INTEGER,
      target_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_reconciliations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      book_balance_vnd INTEGER NOT NULL,
      actual_balance_vnd INTEGER NOT NULL,
      diff_vnd INTEGER NOT NULL,
      adjustment_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('LEND', 'BORROW', 'INSTALLMENT')),
      person_or_title TEXT NOT NULL,
      total_amount_vnd INTEGER NOT NULL CHECK(total_amount_vnd > 0),
      remaining_amount_vnd INTEGER NOT NULL CHECK(remaining_amount_vnd >= 0),
      monthly_installment_vnd INTEGER NOT NULL DEFAULT 0,
      total_months INTEGER NOT NULL DEFAULT 0,
      paid_months INTEGER NOT NULL DEFAULT 0,
      due_day_of_month INTEGER,
      due_date TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'SETTLED')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS debt_payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      debt_id TEXT NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
      account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0),
      note TEXT,
      paid_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_workspaces_user ON workspaces(user_id);
    CREATE INDEX IF NOT EXISTS idx_accounts_workspace ON accounts(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_categories_workspace ON categories(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_tx_user_workspace_date ON transactions(user_id, workspace_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_user_review ON transactions(user_id, review_status, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_transfer_lookup ON transactions(user_id, amount_vnd, occurred_at);
    CREATE INDEX IF NOT EXISTS idx_reimb_expense ON reimbursement_links(expense_tx_id);
    CREATE INDEX IF NOT EXISTS idx_reimb_refund ON reimbursement_links(refund_tx_id);
    CREATE INDEX IF NOT EXISTS idx_rules_user ON auto_rules(user_id, workspace_id);
    CREATE INDEX IF NOT EXISTS idx_commitments_workspace ON commitments(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_debts_user_ws ON debts(user_id, workspace_id, kind, status);
    CREATE INDEX IF NOT EXISTS idx_debt_payments_debt ON debt_payments(debt_id);
  `);

  // Safe migration for credit card metadata columns on existing databases
  const accountCols = db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
  const colNames = new Set(accountCols.map((c) => c.name));
  if (!colNames.has('credit_limit_vnd')) {
    db.exec('ALTER TABLE accounts ADD COLUMN credit_limit_vnd INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('statement_day')) {
    db.exec('ALTER TABLE accounts ADD COLUMN statement_day INTEGER');
  }
  if (!colNames.has('due_day')) {
    db.exec('ALTER TABLE accounts ADD COLUMN due_day INTEGER');
  }
  if (!colNames.has('color')) {
    db.exec('ALTER TABLE accounts ADD COLUMN color TEXT');
  }

  // Safe migration for historical balance snapshot after each transaction
  const txCols = db.prepare('PRAGMA table_info(transactions)').all() as Array<{ name: string }>;
  const txColNames = new Set(txCols.map((c) => c.name));
  if (!txColNames.has('balance_after_vnd')) {
    db.exec('ALTER TABLE transactions ADD COLUMN balance_after_vnd INTEGER');
  }

  // Safe migration for encrypted Gmail IMAP receipt scanner settings on users
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const userColNames = new Set(userCols.map((c) => c.name));
  if (!userColNames.has('gmail_email')) {
    db.exec('ALTER TABLE users ADD COLUMN gmail_email TEXT');
  }
  if (!userColNames.has('gmail_app_password_enc')) {
    db.exec('ALTER TABLE users ADD COLUMN gmail_app_password_enc TEXT');
  }
  if (!userColNames.has('gmail_last_sync_at')) {
    db.exec('ALTER TABLE users ADD COLUMN gmail_last_sync_at TEXT');
  }
  if (!userColNames.has('is_disabled')) {
    db.exec('ALTER TABLE users ADD COLUMN is_disabled INTEGER NOT NULL DEFAULT 0');
  }

  // Safe idempotent cleanup: Credit Card inflows (+X limit restore / top-up) must be TRANSFER (0đ Income), never inflated monthly/daily Income
  db.exec(`
    UPDATE transactions
    SET type = 'TRANSFER',
        net_amount_vnd = 0,
        category_id = NULL
    WHERE type = 'INCOME'
      AND account_id IN (SELECT id FROM accounts WHERE kind = 'CREDIT')
      AND COALESCE(LOWER(note), '') NOT LIKE '%hoan tien%'
      AND COALESCE(LOWER(note), '') NOT LIKE '%hoàn tiền%'
      AND COALESCE(LOWER(note), '') NOT LIKE '%refund%'
      AND COALESCE(LOWER(note), '') NOT LIKE '%cashback%';
  `);
}
