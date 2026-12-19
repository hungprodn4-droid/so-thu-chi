import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { createDatabase, setDbForTesting } from '../server/db/schema.ts';

describe('Safe-to-Spend Math, Burn Rate Alerts & Multi-User API Isolation', () => {
  beforeEach(() => {
    const db = createDatabase(':memory:');
    setDbForTesting(db);
  });

  it('enforces strict data isolation between two registered friends and routes Webhooks accurately', async () => {
    const app = createApp();

    // Friend A registers (Owner, blank ledger)
    const regA = await request(app).post('/api/auth/register').send({
      email: 'usera@friends.vn',
      password: 'password123',
      displayName: 'User A',
      withSampleData: false,
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.token as string;
    const webhookKeyA = regA.body.user.webhookKey as string;

    // Friend B registers (blank ledger)
    const regB = await request(app).post('/api/auth/register').send({
      email: 'userb@friends.vn',
      password: 'password123',
      displayName: 'User B',
      withSampleData: false,
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.token as string;

    // Push a Vietcombank notification via User A's personal Webhook Key
    const whRes = await request(app)
      .post('/api/webhooks/ingest')
      .set('X-Webhook-Key', webhookKeyA)
      .send({
        package: 'com.VCB',
        text: 'SD TK 0071004567 -540,000VND luc 10:00 10/12/2026. SD 11,910,000VND. Ref HIGHLANDS COFFEE TIEC NHOM',
        receivedAt: '2026-12-10T03:00:00.000Z',
      });
    expect(whRes.status).toBe(201);
    expect(whRes.body.duplicate).toBe(false);

    // Sending identical SMS a second time is deduplicated (HTTP 200 duplicate: true)
    const dupRes = await request(app)
      .post('/api/webhooks/ingest')
      .set('X-Webhook-Key', webhookKeyA)
      .send({
        package: 'com.VCB',
        text: 'SD TK 0071004567 -540,000VND luc 10:00 10/12/2026. SD 11,910,000VND. Ref HIGHLANDS COFFEE TIEC NHOM',
        receivedAt: '2026-12-10T03:00:30.000Z',
      });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicate).toBe(true);

    // Check User A's Dashboard on Day 10 of December:
    // Coffee budget is 800,000đ -> 540,000đ spent on Day 10 = 67.5% (> 32% month progress + 15%) -> triggers Burn Rate Alert!
    const dashA = await request(app)
      .get('/api/finance/dashboard?date=2026-12-10T12:00:00.000Z')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(dashA.status).toBe(200);
    expect(dashA.body.summary.spentMonthNetVnd).toBe(540000);
    expect(dashA.body.summary.burnRateAlerts.length).toBeGreaterThanOrEqual(1);
    expect(dashA.body.summary.burnRateAlerts[0].categorySlug).toBe('coffee');

    // User B's ledger & Safe-to-Spend must have ZERO transactions from User A
    const txB = await request(app)
      .get('/api/finance/transactions')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(txB.status).toBe(200);
    expect(txB.body.transactions).toHaveLength(0);

    // User B cannot delete User A's transaction
    const txIdA = whRes.body.transaction.id as string;
    const delAttempt = await request(app)
      .delete(`/api/finance/transactions/${txIdA}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(delAttempt.status).toBe(404);
  });

  it('compresses tomorrow Safe-to-Spend when overspending today and triggers >5% Petty Cash alert on Quick Reconcile', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'solo@friends.vn',
      password: 'password123',
      displayName: 'Solo',
      withSampleData: false,
    });
    const token = reg.body.token as string;

    // Baseline Safe-to-Spend before spending today
    const beforeDash = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    const openingToday = beforeDash.body.summary.dailyOpeningAllowanceVnd as number;
    const beforeTomorrow = beforeDash.body.summary.tomorrowProjectedAllowanceVnd as number;
    expect(openingToday).toBeGreaterThan(0);

    // Spend 600,000đ via Quick NLP bar
    const quickRes = await request(app)
      .post('/api/finance/quick-add')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'mua giày chạy bộ 600k vcb' });
    expect(quickRes.status).toBe(201);

    const afterDash = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(afterDash.body.summary.remainingTodayVnd).toBe(openingToday - 600000);
    expect(afterDash.body.summary.tomorrowProjectedAllowanceVnd).toBeLessThan(beforeTomorrow);

    // Quick Cash Reconcile: default cash is 520,000đ -> user counts only 350,000đ in wallet (170,000đ missing -> >5% of 770,000đ total spend)
    const recRes = await request(app)
      .post('/api/finance/reconcile-cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ actualCashVnd: 350000 });
    expect(recRes.status).toBe(200);
    expect(recRes.body.diffVnd).toBe(-170000);
    expect(recRes.body.pettyCashLeakage.exceedsThreshold).toBe(true);
  });

  it('verifies 60s Swipe Review card flow, Live Simulator scenarios, MacroDroid JSON export, UTF-8 CSV export, and Telegram Bot pairing', async () => {
    const { handleTelegramMessageText } = await import('../server/services/telegramBot.ts');
    const app = createApp();

    const reg = await request(app).post('/api/auth/register').send({
      email: 'fullflow@friends.vn',
      password: 'password123',
      displayName: 'Minh Anh',
      withSampleData: true,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const personalWsId = reg.body.user.workspaces[0].id as string;

    // 1. Fetch 60s Swipe Review queue (seeded with 4 pending cards)
    const queueBefore = await request(app)
      .get(`/api/finance/review-queue?workspaceId=${personalWsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(queueBefore.status).toBe(200);
    expect(queueBefore.body.cards.length).toBe(4);
    expect(queueBefore.body.openReimbursables.length).toBe(1);

    // Confirm first card and learn Personal Auto-Rule
    const topCardId = queueBefore.body.cards[0].id as string;
    const decideConfirm = await request(app)
      .post(`/api/finance/review/${topCardId}/decide`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'CONFIRM', learnRule: true });
    expect(decideConfirm.status).toBe(200);

    // Link the incoming 250,000đ MoMo refund card directly to the open Haidilao group expense!
    const refundCard = queueBefore.body.cards.find(
      (c: { type: string }) => c.type === 'INCOME'
    );
    const openGroupDinnerId = queueBefore.body.openReimbursables[0].id as string;
    const decideReimb = await request(app)
      .post(`/api/finance/review/${refundCard.id}/decide`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        action: 'REIMBURSE_LINK',
        reimburseExpenseTxId: openGroupDinnerId,
      });
    expect(decideReimb.status).toBe(200);
    expect(decideReimb.body.linkResult.expenseNetVnd).toBe(500000);

    // 2. Run Live Notification Simulator: TCB -300k + MoMo +300k internal transfer pair
    const simRes = await request(app)
      .post('/api/webhooks/simulate')
      .set('Authorization', `Bearer ${token}`)
      .send({ scenario: 'internal_transfer_pair' });
    expect(simRes.status).toBe(201);
    expect(simRes.body.results[1].pairedAsTransfer).toBe(true);

    // 3. Export Android MacroDroid JSON & UTF-8 BOM CSV
    const macroRes = await request(app)
      .get('/api/webhooks/macrodroid-template')
      .set('Authorization', `Bearer ${token}`);
    expect(macroRes.status).toBe(200);
    expect(macroRes.text).toContain('com.VCB');
    expect(macroRes.text).toContain(reg.body.user.webhookKey);

    const csvRes = await request(app)
      .get(`/api/finance/export.csv?workspaceId=${personalWsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text.startsWith('\uFEFFThoi_Gian,Workspace')).toBe(true);

    // 4. Pair Telegram Bot via 6-digit code and log an expense from Telegram chat
    const codeRes = await request(app)
      .post('/api/auth/telegram-link-code')
      .set('Authorization', `Bearer ${token}`);
    const code = codeRes.body.code as string;
    expect(code).toMatch(/^\d{6}$/);

    const startReply = await handleTelegramMessageText('99887766', `/start ${code}`);
    expect(startReply).toContain('Minh Anh');

    const chatExpenseReply = await handleTelegramMessageText(
      '99887766',
      'trà đá vỉa hè 10k tiền mặt'
    );
    expect(chatExpenseReply).toContain('-10.000đ');
    expect(chatExpenseReply).toContain('Còn được tiêu hôm nay');
  });
});
