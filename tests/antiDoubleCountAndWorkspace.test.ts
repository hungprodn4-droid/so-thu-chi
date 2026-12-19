import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, setDbForTesting } from '../server/db/schema.ts';
import type { DbInstance } from '../server/db/schema.ts';
import { provisionNewUserDefaults } from '../server/db/seedUser.ts';
import {
  ingestAndCleanTransaction,
  linkReimbursement,
} from '../server/engine/antiDoubleCount.ts';
import { learnPersonalAutoRule } from '../server/engine/categorizer.ts';
import { computeSafeToSpendDashboard } from '../server/engine/proactiveControl.ts';

describe('Anti-Double Counting, Personal Auto-Rule & Multi-Workspace Isolation', () => {
  let db: DbInstance;
  const userId = 'usr_test_1';

  beforeEach(() => {
    db = createDatabase(':memory:');
    setDbForTesting(db);
    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, is_owner, webhook_key, created_at)
       VALUES (?, 'minh@test.vn', 'hash', 'Minh', 1, 'whk_test_1', ?)`
    ).run(userId, new Date().toISOString());
    provisionNewUserDefaults(db, userId, { withSampleTransactions: false });
  });

  it('automatically pairs opposite-direction internal transfers within ±15m so net Expense & Income = 0đ', () => {
    const t1 = '2026-12-15T10:00:00.000Z';
    const t2 = '2026-12-15T10:02:30.000Z';

    // Leg 1: Withdraw 500,000đ from VCB
    const leg1 = ingestAndCleanTransaction(db, {
      userId,
      institutionId: 'vcb',
      direction: 'EXPENSE',
      amountVnd: 500000,
      note: 'NAP VI MOMO',
      source: 'WEBHOOK',
      occurredAt: t1,
    });
    expect(leg1.pairedAsTransfer).toBe(false);

    // Leg 2: Receive +500,000đ in MoMo 2.5 minutes later
    const leg2 = ingestAndCleanTransaction(db, {
      userId,
      institutionId: 'momo',
      direction: 'INCOME',
      amountVnd: 500000,
      note: 'Nạp tiền từ Vietcombank',
      source: 'WEBHOOK',
      occurredAt: t2,
    });

    expect(leg2.pairedAsTransfer).toBe(true);
    expect(leg2.pairedWithTransactionId).toBe(leg1.transaction.id);

    const dash = computeSafeToSpendDashboard(db, {
      userId,
      referenceDate: new Date('2026-12-15T15:00:00.000Z'),
    });
    expect(dash.spentMonthNetVnd).toBe(0);
    expect(dash.extraIncomeMonthVnd).toBe(0);
  });

  it('calculates net spending accurately when linking 3 friend reimbursements to a 1,000,000đ group bill', () => {
    const refDate = new Date('2026-12-15T18:00:00.000Z');

    // Pay 1,000,000đ for group dinner
    const dinner = ingestAndCleanTransaction(db, {
      userId,
      institutionId: 'vcb',
      direction: 'EXPENSE',
      amountVnd: 1000000,
      note: 'Ăn lẩu nhóm 4 người',
      source: 'MANUAL',
      isReimbursable: true,
      occurredAt: '2026-12-15T12:00:00.000Z',
    });

    // 3 friends pay back 250,000đ each = 750,000đ total
    for (const friend of ['Nam', 'Lan', 'Hùng']) {
      const refund = ingestAndCleanTransaction(db, {
        userId,
        institutionId: 'vcb',
        direction: 'INCOME',
        amountVnd: 250000,
        counterparty: friend,
        note: `${friend} trả tiền lẩu`,
        source: 'WEBHOOK',
        occurredAt: '2026-12-15T13:00:00.000Z',
      });

      linkReimbursement(db, {
        userId,
        expenseTxId: String(dinner.transaction.id),
        refundTxId: String(refund.transaction.id),
      });
    }

    const dash = computeSafeToSpendDashboard(db, {
      userId,
      referenceDate: refDate,
    });

    // Gross spent was 1,000,000đ, but real personal spending is strictly 250,000đ, and fake income is 0đ!
    expect(dash.grossSpentMonthVnd).toBe(1000000);
    expect(dash.reimbursedOffsetMonthVnd).toBe(750000);
    expect(dash.spentMonthNetVnd).toBe(250000);
    expect(dash.extraIncomeMonthVnd).toBe(0);
  });

  it('learns Personal Auto-Rules from 1 confirmation and auto-confirms future transactions', () => {
    const ws = db
      .prepare("SELECT id FROM workspaces WHERE user_id = ? AND type = 'PERSONAL'")
      .get(userId) as { id: string };
    const housingCat = db
      .prepare("SELECT id FROM categories WHERE user_id = ? AND workspace_id = ? AND slug = 'housing'")
      .get(userId, ws.id) as { id: string };

    // First transfer to landlady "TRAN THI HONG" has ambiguous note -> NEEDS_REVIEW
    const first = ingestAndCleanTransaction(db, {
      userId,
      workspaceId: ws.id,
      institutionId: 'vcb',
      direction: 'EXPENSE',
      amountVnd: 3500000,
      counterparty: 'TRAN THI HONG',
      note: 'IBFT TRAN THI HONG',
      source: 'WEBHOOK',
      occurredAt: '2026-12-05T09:00:00.000Z',
    });
    expect(first.transaction.review_status).toBe('NEEDS_REVIEW');

    // User assigns Housing category once -> learns rule
    learnPersonalAutoRule(db, {
      userId,
      workspaceId: ws.id,
      categoryId: housingCat.id,
      counterparty: 'TRAN THI HONG',
      note: 'IBFT TRAN THI HONG',
    });

    // Second transfer next month to "TRAN THI HONG" -> automatically CONFIRMED into Housing!
    const second = ingestAndCleanTransaction(db, {
      userId,
      workspaceId: ws.id,
      institutionId: 'vcb',
      direction: 'EXPENSE',
      amountVnd: 3500000,
      counterparty: 'TRAN THI HONG',
      note: 'IBFT TRAN THI HONG THANG SAU',
      source: 'WEBHOOK',
      occurredAt: '2026-12-15T09:00:00.000Z',
    });
    expect(second.transaction.category_id).toBe(housingCat.id);
    expect(second.transaction.review_status).toBe('CONFIRMED');
  });

  it('strictly isolates Business and Custodial workspace cashflows from Personal Safe-to-Spend', () => {
    const refDate = new Date('2026-12-15T12:00:00.000Z');
    const before = computeSafeToSpendDashboard(db, { userId, referenceDate: refDate });

    const bizWs = db
      .prepare("SELECT id FROM workspaces WHERE user_id = ? AND type = 'BUSINESS'")
      .get(userId) as { id: string };

    // Record a huge 50,000,000đ business supplier expense in Business Workspace
    ingestAndCleanTransaction(db, {
      userId,
      workspaceId: bizWs.id,
      institutionId: 'mbbank',
      direction: 'EXPENSE',
      amountVnd: 50000000,
      note: 'Nhập lô hàng kinh doanh 50 triệu',
      source: 'WEBHOOK',
      occurredAt: '2026-12-15T11:00:00.000Z',
    });

    const after = computeSafeToSpendDashboard(db, { userId, referenceDate: refDate });
    expect(after.remainingTodayVnd).toBe(before.remainingTodayVnd);
    expect(after.spentMonthNetVnd).toBe(0);
  });
});
