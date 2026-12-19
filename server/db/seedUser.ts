import type { DbInstance } from './schema.ts';
import { generateId } from '../utils/crypto.ts';

interface CategorySeed {
  slug: string;
  name: string;
  kind: 'EXPENSE' | 'INCOME';
  icon: string;
  color: string;
  budgetVnd: number;
}

const PERSONAL_CATEGORIES: CategorySeed[] = [
  { slug: 'food', name: 'Ăn uống hằng ngày', kind: 'EXPENSE', icon: 'utensils', color: '#1b6b50', budgetVnd: 4500000 },
  { slug: 'coffee', name: 'Cà phê & Trà sữa', kind: 'EXPENSE', icon: 'coffee', color: '#b45309', budgetVnd: 800000 },
  { slug: 'transport', name: 'Đi lại & Xăng xe', kind: 'EXPENSE', icon: 'bike', color: '#0369a1', budgetVnd: 1200000 },
  { slug: 'housing', name: 'Nhà ở & Điện nước', kind: 'EXPENSE', icon: 'home', color: '#475569', budgetVnd: 4800000 },
  { slug: 'groceries', name: 'Siêu thị & Tạp hóa', kind: 'EXPENSE', icon: 'shopping-basket', color: '#15803d', budgetVnd: 1600000 },
  { slug: 'shopping', name: 'Mua sắm cá nhân', kind: 'EXPENSE', icon: 'shopping-bag', color: '#c2410c', budgetVnd: 1500000 },
  { slug: 'health', name: 'Sức khỏe & Thuốc', kind: 'EXPENSE', icon: 'heart-pulse', color: '#be123c', budgetVnd: 600000 },
  { slug: 'subscriptions', name: 'Gói đăng ký & Giải trí', kind: 'EXPENSE', icon: 'tv', color: '#0f766e', budgetVnd: 500000 },
  { slug: 'social', name: 'Hiếu hỉ & Bạn bè', kind: 'EXPENSE', icon: 'gift', color: '#a16207', budgetVnd: 1000000 },
  { slug: 'petty_cash', name: 'Chi vặt không định danh', kind: 'EXPENSE', icon: 'coins', color: '#64748b', budgetVnd: 400000 },
  { slug: 'other_expense', name: 'Chi tiêu khác', kind: 'EXPENSE', icon: 'receipt', color: '#52525b', budgetVnd: 0 },
  { slug: 'salary', name: 'Lương & Thưởng', kind: 'INCOME', icon: 'wallet', color: '#15803d', budgetVnd: 0 },
  { slug: 'side_income', name: 'Thu nhập phụ', kind: 'INCOME', icon: 'trending-up', color: '#0d9488', budgetVnd: 0 },
];

const BUSINESS_CATEGORIES: CategorySeed[] = [
  { slug: 'biz_ops', name: 'Chi phí vận hành / Hàng hóa', kind: 'EXPENSE', icon: 'briefcase', color: '#0369a1', budgetVnd: 0 },
  { slug: 'biz_ads', name: 'Marketing & Công cụ', kind: 'EXPENSE', icon: 'megaphone', color: '#b45309', budgetVnd: 0 },
  { slug: 'biz_revenue', name: 'Doanh thu khách hàng', kind: 'INCOME', icon: 'trending-up', color: '#15803d', budgetVnd: 0 },
];

const CUSTODIAL_CATEGORIES: CategorySeed[] = [
  { slug: 'custodial_out', name: 'Chi trả hộ / Hoàn quỹ', kind: 'EXPENSE', icon: 'arrow-up-right', color: '#475569', budgetVnd: 0 },
  { slug: 'custodial_in', name: 'Nhận tiền giữ hộ / Quỹ nhóm', kind: 'INCOME', icon: 'shield', color: '#0f766e', budgetVnd: 0 },
];

export function provisionNewUserDefaults(
  db: DbInstance,
  userId: string,
  options?: { withSampleTransactions?: boolean }
): { personalWorkspaceId: string } {
  const now = new Date().toISOString();

  const personalWsId = generateId('ws');
  const businessWsId = generateId('ws');
  const custodialWsId = generateId('ws');

  const insertWs = db.prepare(`
    INSERT INTO workspaces (id, user_id, name, type, is_default, monthly_income_vnd, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAcc = db.prepare(`
    INSERT INTO accounts (id, user_id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCat = db.prepare(`
    INSERT INTO categories (id, user_id, workspace_id, slug, name, kind, icon, color, monthly_budget_vnd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCommitment = db.prepare(`
    INSERT INTO commitments (id, user_id, workspace_id, kind, name, target_amount_vnd, accumulated_vnd, monthly_slice_vnd, due_day_of_month, target_date, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const tx = db.transaction(() => {
    insertWs.run(personalWsId, userId, 'Cá nhân', 'PERSONAL', 1, 22000000, now);
    insertWs.run(businessWsId, userId, 'Làm ăn / Dự án', 'BUSINESS', 0, 0, now);
    insertWs.run(custodialWsId, userId, 'Giữ hộ / Thu hộ', 'CUSTODIAL', 0, 0, now);

    // Accounts for Personal workspace
    insertAcc.run(generateId('acc'), userId, personalWsId, 'Vietcombank', 'BANK', 'vcb', '4567', 12450000, now);
    insertAcc.run(generateId('acc'), userId, personalWsId, 'Techcombank', 'BANK', 'tcb', '6011', 5800000, now);
    insertAcc.run(generateId('acc'), userId, personalWsId, 'Ví MoMo', 'EWALLET', 'momo', null, 840000, now);
    insertAcc.run(generateId('acc'), userId, personalWsId, 'Tiền mặt', 'CASH', 'cash', null, 520000, now);
    db.prepare(`
      INSERT INTO accounts (id, user_id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, credit_limit_vnd, statement_day, due_day, created_at)
      VALUES (?, ?, ?, 'Thẻ tín dụng Visa', 'CREDIT', 'credit_card', '8899', 0, 30000000, 20, 5, ?)
    `).run(generateId('acc'), userId, personalWsId, now);

    // Accounts for Business & Custodial workspaces
    insertAcc.run(generateId('acc'), userId, businessWsId, 'MB Bank Dự án', 'BANK', 'mbbank', '4321', 28000000, now);
    insertAcc.run(generateId('acc'), userId, custodialWsId, 'ACB Giữ hộ nhóm', 'BANK', 'acb', '5678', 7500000, now);

    for (const c of PERSONAL_CATEGORIES) {
      insertCat.run(generateId('cat'), userId, personalWsId, c.slug, c.name, c.kind, c.icon, c.color, c.budgetVnd);
    }
    for (const c of BUSINESS_CATEGORIES) {
      insertCat.run(generateId('cat'), userId, businessWsId, c.slug, c.name, c.kind, c.icon, c.color, c.budgetVnd);
    }
    for (const c of CUSTODIAL_CATEGORIES) {
      insertCat.run(generateId('cat'), userId, custodialWsId, c.slug, c.name, c.kind, c.icon, c.color, c.budgetVnd);
    }

    // Default proactive commitments on Personal workspace
    insertCommitment.run(
      generateId('cmt'),
      userId,
      personalWsId,
      'FIXED_SAVING',
      'Tiết kiệm cố định đầu tháng (20%)',
      4400000,
      4400000,
      4400000,
      1,
      null,
      now
    );
    insertCommitment.run(
      generateId('cmt'),
      userId,
      personalWsId,
      'FIXED_BILL',
      'Tiền thuê nhà + Điện nước & Wifi',
      4500000,
      4500000,
      4500000,
      5,
      null,
      now
    );
    insertCommitment.run(
      generateId('cmt'),
      userId,
      personalWsId,
      'SINKING_FUND',
      'Quỹ chìm: Bảo dưỡng xe & Thay lốp',
      2400000,
      1200000,
      400000,
      null,
      '2027-03-31',
      now
    );
    insertCommitment.run(
      generateId('cmt'),
      userId,
      personalWsId,
      'SINKING_FUND',
      'Quỹ chìm: Lễ Tết & Quà gia đình',
      12000000,
      8000000,
      1000000,
      null,
      '2027-01-25',
      now
    );
  });

  tx();

  if (options?.withSampleTransactions) {
    seedSampleTransactionsForUser(db, userId);
  }

  return { personalWorkspaceId: personalWsId };
}

export function seedSampleTransactionsForUser(db: DbInstance, userId: string): void {
  const workspaces = db
    .prepare('SELECT id, type FROM workspaces WHERE user_id = ?')
    .all(userId) as Array<{ id: string; type: string }>;

  const personalWs = workspaces.find((w) => w.type === 'PERSONAL');
  const businessWs = workspaces.find((w) => w.type === 'BUSINESS');
  if (!personalWs) return;

  const accounts = db
    .prepare('SELECT id, workspace_id, institution_id, kind FROM accounts WHERE user_id = ?')
    .all(userId) as Array<{ id: string; workspace_id: string; institution_id: string | null; kind: string }>;

  const vcb = accounts.find((a) => a.workspace_id === personalWs.id && a.institution_id === 'vcb') ?? accounts[0];
  const momo = accounts.find((a) => a.workspace_id === personalWs.id && a.institution_id === 'momo') ?? vcb;
  const cash = accounts.find((a) => a.workspace_id === personalWs.id && a.kind === 'CASH') ?? vcb;
  const bizAcc = businessWs
    ? accounts.find((a) => a.workspace_id === businessWs.id)
    : undefined;

  if (!vcb) return;

  const cats = db
    .prepare('SELECT id, workspace_id, slug FROM categories WHERE user_id = ?')
    .all(userId) as Array<{ id: string; workspace_id: string; slug: string }>;

  const catId = (slug: string, wsId = personalWs.id) =>
    cats.find((c) => c.workspace_id === wsId && c.slug === slug)?.id ?? null;

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const todayDay = Math.max(2, now.getDate());
  const isoOnDay = (day: number, hhmm: string) => {
    const d = String(Math.min(day, todayDay)).padStart(2, '0');
    return `${y}-${m}-${d}T${hhmm}:00.000Z`;
  };

  const insertTx = db.prepare(`
    INSERT INTO transactions (
      id, user_id, workspace_id, account_id, category_id, type,
      amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
      raw_source_text, source, confidence, review_status, transfer_pair_id,
      is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertReimb = db.prepare(`
    INSERT INTO reimbursement_links (id, user_id, expense_tx_id, refund_tx_id, allocated_vnd, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const runSeed = db.transaction(() => {
    // 1. Confirmed daily expenses (with Coffee pushing Burn Rate Alert > 75% early/mid month!)
    insertTx.run(
      generateId('tx'), userId, personalWs.id, cash.id, catId('food'), 'EXPENSE',
      55000, 55000, 'Phở Thìn', null, 'Phở tái lăn buổi sáng',
      'phở tái lăn 55k tiền mặt', 'NLP', 0.95, 'CONFIRMED', null,
      0, null, isoOnDay(todayDay, '07:45'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, vcb.id, catId('coffee'), 'EXPENSE',
      69000, 69000, 'HIGHLANDS COFFEE', null, 'HIGHLANDS COFFEE Q1',
      'SD TK 0071004567 -69,000VND Ref HIGHLANDS COFFEE Q1', 'DEMO', 0.96, 'CONFIRMED', null,
      0, null, isoOnDay(todayDay, '09:10'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, momo.id, catId('coffee'), 'EXPENSE',
      580000, 580000, 'Katinat & Phúc Long (tích lũy đầu tháng)', null, 'Mua cà phê & trà mời đồng nghiệp',
      null, 'DEMO', 0.94, 'CONFIRMED', null,
      0, null, isoOnDay(Math.max(1, todayDay - 3), '14:00'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, momo.id, catId('transport'), 'EXPENSE',
      70000, 70000, 'Petrolimex', null, 'Đổ xăng RON95',
      'Bạn vừa thanh toán 70.000đ cho Petrolimex qua Ví MoMo.', 'DEMO', 0.95, 'CONFIRMED', null,
      0, null, isoOnDay(Math.max(1, todayDay - 2), '18:05'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, vcb.id, catId('groceries'), 'EXPENSE',
      420000, 420000, 'WinMart', null, 'Mua đồ ăn tươi trong tuần',
      'SD TK 0071004567 -420,000VND Ref WINMART', 'DEMO', 0.93, 'CONFIRMED', null,
      0, null, isoOnDay(Math.max(1, todayDay - 4), '19:30'), null, now.toISOString()
    );

    // 2. Group dinner Reimbursable Expense: Paid 1,000,000đ for 4 people, 1 friend paid back 250,000đ linked, 1 friend paid 250,000đ waiting in Swipe Review!
    const groupDinnerId = generateId('tx');
    const refund1Id = generateId('tx');
    insertTx.run(
      groupDinnerId, userId, personalWs.id, vcb.id, catId('food'), 'EXPENSE',
      1000000, 750000, 'Lẩu Haidilao Bitexco', null, 'Ăn lẩu nhóm 4 người (ứng trước trả bill)',
      'SD TK 0071004567 -1,000,000VND Ref HAIDILAO BITEXCO', 'DEMO', 0.95, 'CONFIRMED', null,
      1, 250000, isoOnDay(Math.max(1, todayDay - 1), '20:15'), null, now.toISOString()
    );
    insertTx.run(
      refund1Id, userId, personalWs.id, vcb.id, catId('food'), 'INCOME',
      250000, 0, 'Lê Minh Tuấn', '1903881122', 'TUAN TRA TIEN LAU HAIDILAO',
      'SD TK 0071004567 +250,000VND Ref TUAN TRA TIEN LAU HAIDILAO', 'DEMO', 0.95, 'CONFIRMED', null,
      0, null, isoOnDay(Math.max(1, todayDay - 1), '21:05'), null, now.toISOString()
    );
    insertReimb.run(generateId('rl'), userId, groupDinnerId, refund1Id, 250000, now.toISOString());

    // 3. Internal transfer pair (VCB -> MoMo 500,000đ) — Zero double-counting!
    const pairId = generateId('pair');
    insertTx.run(
      generateId('tx'), userId, personalWs.id, vcb.id, null, 'TRANSFER',
      500000, 0, 'Ví MoMo', null, 'Nạp tiền vào Ví MoMo (Tự động khớp cặp Chuyển ví)',
      'SD TK 0071004567 -500,000VND Ref NAP VI MOMO', 'DEMO', 0.99, 'CONFIRMED', pairId,
      0, null, isoOnDay(Math.max(1, todayDay - 2), '10:00'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, momo.id, null, 'TRANSFER',
      500000, 0, 'Vietcombank', null, 'Nhận nạp ví từ Vietcombank (Tự động khớp cặp Chuyển ví)',
      'Ví MoMo: +500.000đ từ nguồn tiền Vietcombank.', 'DEMO', 0.99, 'CONFIRMED', pairId,
      0, null, isoOnDay(Math.max(1, todayDay - 2), '10:01'), null, now.toISOString()
    );

    // 4. Four uncertain transactions waiting in "Chốt sổ 60s cuối ngày (Swipe Review)"!
    insertTx.run(
      generateId('tx'), userId, personalWs.id, vcb.id, catId('food'), 'EXPENSE',
      48000, 48000, 'NGUYEN THI BICH', '0071998821', 'NGUYEN THI BICH chuyen khoan 12h15',
      'SD TK 0071004567 -48,000VND luc 12:15. Ref IBFT NGUYEN THI BICH', 'DEMO', 0.72, 'NEEDS_REVIEW', null,
      0, null, isoOnDay(todayDay, '12:15'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, momo.id, catId('food'), 'INCOME',
      250000, 250000, 'Trần Hoàng Nam', null, 'trả tiền ăn lẩu tối qua (Gợi ý: gắn Hoàn tiền Chi hộ)',
      'Bạn vừa nhận 250.000đ từ Trần Hoàng Nam trên MoMo. Lời nhắn: trả tiền ăn lẩu tối qua.', 'DEMO', 0.65, 'NEEDS_REVIEW', null,
      0, null, isoOnDay(todayDay, '13:10'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, vcb.id, catId('shopping'), 'EXPENSE',
      165000, 165000, 'PHAM VAN HUNG', '1903771234', 'CK THANH TOAN DON HANG',
      'SD TK 0071004567 -165,000VND luc 16:40. Ref PHAM VAN HUNG CK THANH TOAN', 'DEMO', 0.45, 'NEEDS_REVIEW', null,
      0, null, isoOnDay(todayDay, '16:40'), null, now.toISOString()
    );
    insertTx.run(
      generateId('tx'), userId, personalWs.id, momo.id, catId('transport'), 'EXPENSE',
      38000, 38000, 'Xanh SM', null, 'Di chuyển chiều về',
      'Bạn vừa thanh toán 38.000đ cho GSM Xanh SM qua Ví MoMo.', 'DEMO', 0.84, 'NEEDS_REVIEW', null,
      0, null, isoOnDay(todayDay, '17:50'), null, now.toISOString()
    );

    // 5. Large Business Workspace transaction (proving strict Multi-Workspace isolation!)
    if (businessWs && bizAcc) {
      insertTx.run(
        generateId('tx'), userId, businessWs.id, bizAcc.id, catId('biz_ops', businessWs.id), 'EXPENSE',
        15500000, 15500000, 'Nhà cung cấp Thiết bị & Server', null, 'Thanh toán lô hàng & hạ tầng dự án (Không ảnh hưởng Safe-to-Spend cá nhân)',
        'TK 0987654321|GD: -15,500,000VND|ND: THANH TOAN LO HANG DU AN', 'DEMO', 0.98, 'CONFIRMED', null,
        0, null, isoOnDay(Math.max(1, todayDay - 1), '11:00'), null, now.toISOString()
      );
    }

    // 6. Credit Card swipe + Sample Debts (LEND, BORROW, INSTALLMENT)
    const ccAcc = accounts.find((a) => a.workspace_id === personalWs.id && a.kind === 'CREDIT');
    if (ccAcc) {
      insertTx.run(
        generateId('tx'), userId, personalWs.id, ccAcc.id, catId('shopping'), 'EXPENSE',
        450000, 450000, 'SHOPEE VN', null, 'Mua đồ gia dụng Shopee (Quẹt thẻ tín dụng *8899)',
        'The tin dung *8899 chi tieu 450,000 VND tai SHOPEE VN', 'DEMO', 0.96, 'CONFIRMED', null,
        0, null, isoOnDay(Math.max(1, todayDay - 2), '15:20'), null, now.toISOString()
      );
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - 450000 WHERE id = ?').run(ccAcc.id);
    }

    const insertDebt = db.prepare(`
      INSERT INTO debts (
        id, user_id, workspace_id, kind, person_or_title, total_amount_vnd,
        remaining_amount_vnd, monthly_installment_vnd, total_months, paid_months,
        due_day_of_month, due_date, note, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
    `);

    insertDebt.run(
      generateId('debt'), userId, personalWs.id, 'LEND', 'Minh Khang',
      1500000, 1000000, 0, 0, 0, null, '2026-12-28',
      'Cho mượn đóng tiền trọ (đã trả trước 500k)', now.toISOString()
    );
    insertDebt.run(
      generateId('debt'), userId, personalWs.id, 'BORROW', 'Anh Hai',
      2000000, 2000000, 0, 0, 0, null, '2027-01-10',
      'Mượn tạm lúc đi công tác', now.toISOString()
    );
    insertDebt.run(
      generateId('debt'), userId, personalWs.id, 'INSTALLMENT', 'Trả góp 0% iPhone 16 (Thẻ Visa)',
      18000000, 13500000, 1500000, 12, 3, 25, null,
      'Tự động giữ 1.500.000đ/tháng khỏi Hạn mức Hôm nay', now.toISOString()
    );
  });

  runSeed();
}
