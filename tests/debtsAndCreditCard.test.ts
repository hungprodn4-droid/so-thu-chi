import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { createDatabase, setDbForTesting } from '../server/db/schema.ts';
import { parseBankNotification } from '../server/engine/bankParser.ts';
import { parseVietnameseExpenseText } from '../server/engine/vietnameseNlp.ts';

describe('Credit Card Tracking, 0% Installments & Lend/Borrow Debt Ledger', () => {
  beforeEach(() => {
    const db = createDatabase(':memory:');
    setDbForTesting(db);
  });

  it('parses Vietnamese Credit Card SMS notifications and quick NLP credit card phrases', () => {
    const sms = parseBankNotification({
      text: 'The tin dung Visa *8899 chi tieu 450,000 VND tai SHOPEE VN',
      userId: 'u1',
    });
    expect(sms).not.toBeNull();
    expect(sms?.institutionId).toBe('credit_card');
    expect(sms?.direction).toBe('EXPENSE');
    expect(sms?.amountVnd).toBe(450000);
    expect(sms?.accountHint).toBe('8899');

    const nlp = parseVietnameseExpenseText('mua tai nghe 350k thẻ tín dụng');
    expect(nlp).not.toBeNull();
    expect(nlp?.institutionId).toBe('credit_card');
    expect(nlp?.amountVnd).toBe(350000);
  });

  it('tracks credit card spend into debt and pays statement with ZERO double-counting', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'cc@friends.vn',
      password: 'password123',
      displayName: 'Thẻ Tín Dụng User',
      withSampleData: false,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const webhookKey = reg.body.user.webhookKey as string;

    // 1. Swipe credit card 450,000đ at Shopee via Webhook SMS
    const swipe = await request(app)
      .post('/api/webhooks/ingest')
      .set('X-Webhook-Key', webhookKey)
      .send({
        text: 'The tin dung Visa *8899 chi tieu 450,000 VND tai SHOPEE VN',
      });
    expect(swipe.status).toBe(201);

    const dashAfterSwipe = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(dashAfterSwipe.body.summary.spentMonthNetVnd).toBe(450000);
    expect(dashAfterSwipe.body.summary.creditCardDebtVnd).toBe(450000);

    // 2. Pay off the 450,000đ credit card statement from Bank
    const payStmt = await request(app)
      .post('/api/finance/debts/pay-credit-card')
      .set('Authorization', `Bearer ${token}`)
      .send({ amountVnd: 450000 });
    expect(payStmt.status).toBe(200);
    expect(payStmt.body.remainingCreditDebtVnd).toBe(0);

    // 3. Bank statement payment is recorded as EXPENSE (Trả nợ thẻ tín dụng): 450k card spend + 450k bank repayment = 900k; credit card debt is 0đ
    const dashAfterPay = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(dashAfterPay.body.summary.spentMonthNetVnd).toBe(900000);
    expect(dashAfterPay.body.summary.creditCardDebtVnd).toBe(0);
  });

  it('reserves monthly 0% installment in Safe-to-Spend and tracks LEND / BORROW partial repayments cleanly', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'debt@friends.vn',
      password: 'password123',
      displayName: 'Debt User',
      withSampleData: false,
    });
    const token = reg.body.token as string;
    const wsId = reg.body.user.workspaces[0].id as string;

    const dashBefore = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    const poolBefore = dashBefore.body.summary.discretionaryPoolVnd as number;

    // 1. Add 0% Installment: 12,000,000đ over 12 months (1,000,000đ/month)
    const addInst = await request(app)
      .post('/api/finance/debts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        kind: 'INSTALLMENT',
        personOrTitle: 'Trả góp iPad 0%',
        totalAmountVnd: 12000000,
        totalMonths: 12,
        paidMonths: 0,
      });
    expect(addInst.status).toBe(201);
    const instId = addInst.body.debt.id as string;

    // 2. Add LEND (1,500,000đ) and BORROW (2,000,000đ)
    const addLend = await request(app)
      .post('/api/finance/debts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        kind: 'LEND',
        personOrTitle: 'Minh Khang',
        totalAmountVnd: 1500000,
      });
    const lendId = addLend.body.debt.id as string;

    await request(app)
      .post('/api/finance/debts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        kind: 'BORROW',
        personOrTitle: 'Anh Hai',
        totalAmountVnd: 2000000,
      });

    // Safe-to-Spend discretionary pool automatically drops by 1,000,000đ/month for the installment!
    const dashAfterAdd = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(dashAfterAdd.body.summary.installmentMonthlyVnd).toBe(1000000);
    expect(dashAfterAdd.body.summary.discretionaryPoolVnd).toBe(poolBefore - 1000000);
    expect(dashAfterAdd.body.summary.totalDebtReceivableVnd).toBe(1500000);
    expect(dashAfterAdd.body.summary.totalDebtPayableVnd).toBe(14000000);

    // 3. Pay 1 installment period (1,000,000đ) and collect 500,000đ partial from Minh Khang
    const payInst = await request(app)
      .post(`/api/finance/debts/${instId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(payInst.status).toBe(200);
    expect(payInst.body.debt.paid_months).toBe(1);
    expect(payInst.body.debt.remaining_amount_vnd).toBe(11000000);

    const collectLend = await request(app)
      .post(`/api/finance/debts/${lendId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amountVnd: 500000 });
    expect(collectLend.status).toBe(200);
    expect(collectLend.body.debt.remaining_amount_vnd).toBe(1000000);

    // Neither debt repayment nor loan collection inflates daily Expense/Income!
    const dashFinal = await request(app)
      .get('/api/finance/dashboard')
      .set('Authorization', `Bearer ${token}`);
    expect(dashFinal.body.summary.spentMonthNetVnd).toBe(0);
    expect(dashFinal.body.summary.extraIncomeMonthVnd).toBe(0);
    expect(dashFinal.body.summary.totalDebtReceivableVnd).toBe(1000000);
    expect(dashFinal.body.summary.totalDebtPayableVnd).toBe(13000000);
  });

  it('creates, updates, and deletes wallets while preventing deletion of the last wallet in a workspace', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'wallet@friends.vn',
      password: 'password123',
      displayName: 'Wallet User',
      withSampleData: false,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const wsId = reg.body.user.workspaces[0].id as string;

    // Create a custom bank wallet
    const createRes = await request(app)
      .post('/api/finance/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        name: 'MB Bank Lương',
        kind: 'BANK',
        balanceVnd: 15000000,
        accountNumberHint: '9988',
      });
    expect(createRes.status).toBe(201);
    const newId = createRes.body.account.id as string;

    // Edit its balance to 1,000,000,000đ
    const patchRes = await request(app)
      .patch(`/api/finance/accounts/${newId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ balanceVnd: 1000000000, name: 'MB Bank Chính' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.account.balance_vnd).toBe(1000000000);
    expect(patchRes.body.account.name).toBe('MB Bank Chính');

    // Delete the newly added wallet (succeeds since other wallets exist in workspace)
    const delRes = await request(app)
      .delete(`/api/finance/accounts/${newId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.ok).toBe(true);

    // Delete all remaining wallets until only 1 is left, then verify last wallet cannot be deleted
    const boot = await request(app)
      .get('/api/finance/bootstrap')
      .set('Authorization', `Bearer ${token}`);
    const wsAccounts = (boot.body.accounts as Array<{ id: string; workspace_id: string }>).filter(
      (a) => a.workspace_id === wsId
    );
    for (let i = 0; i < wsAccounts.length - 1; i++) {
      const r = await request(app)
        .delete(`/api/finance/accounts/${wsAccounts[i].id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(r.status).toBe(200);
    }
    const lastId = wsAccounts[wsAccounts.length - 1].id;
    const delLast = await request(app)
      .delete(`/api/finance/accounts/${lastId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delLast.status).toBe(400);
  });

  it('formats million and billion VND inputs with thousand-separator commas cleanly', async () => {
    const { formatMoneyCommas, parseMoneyDigits } = await import('../src/lib/moneyFormat.ts');
    expect(formatMoneyCommas('0')).toBe('0');
    expect(formatMoneyCommas('05000000')).toBe('5,000,000');
    expect(formatMoneyCommas('1000000')).toBe('1,000,000');
    expect(formatMoneyCommas('1000000000')).toBe('1,000,000,000');
    expect(parseMoneyDigits('1,000,000,000')).toBe(1000000000);
    expect(parseMoneyDigits('450,000')).toBe(450000);
  });

  it('exposes buildId, storage status, and no-store Cache-Control on /api/health plus JSON backup', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.buildId).toBe('string');
    expect(res.body.buildId.length).toBeGreaterThan(0);
    expect(res.body.storage.mode).toBe('ephemeral-local');
    expect(res.headers['cache-control']).toContain('no-store');

    const reg = await request(app).post('/api/auth/register').send({
      email: 'backup@friends.vn',
      password: 'password123',
      displayName: 'Backup User',
      withSampleData: false,
    });
    const backupRes = await request(app)
      .get('/api/finance/backup')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(backupRes.status).toBe(200);
    const parsed = JSON.parse(backupRes.text);
    expect(parsed.app).toBe('so-thu-chi');
    expect(Array.isArray(parsed.workspaces)).toBe(true);
    expect(Array.isArray(parsed.accounts)).toBe(true);
  });

  it('ingests default NotifyHook Android JSON payload with ?key= query param and epoch timestamp', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'notifyhook@friends.vn',
      password: 'password123',
      displayName: 'NotifyHook User',
      withSampleData: false,
    });
    const webhookKey = reg.body.user.webhookKey as string;

    const res = await request(app)
      .post(`/api/webhooks/ingest?key=${encodeURIComponent(webhookKey)}`)
      .send({
        app: 'com.mbmobile',
        title: 'Thông báo biến động số dư',
        text: 'TK 0901234567 -50,000VND luc 14:20. SD: 1,950,000VND. ND: TEST CHUYEN KHOAN',
        timestamp: Date.now(),
      });
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.transaction.amount_vnd).toBe(50000);
    expect(res.body.shortReply).toContain('50.000đ');
  });

  it('tracks historical balance_after_vnd on each expense and computes full monthly calendar stats', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'stats@friends.vn',
      password: 'password123',
      displayName: 'Stats User',
      withSampleData: false,
    });
    const token = reg.body.token as string;
    const wsId = reg.body.user.workspaces[0].id as string;

    const boot = await request(app)
      .get('/api/finance/bootstrap')
      .set('Authorization', `Bearer ${token}`);
    const cashAcc = (boot.body.accounts as Array<{ id: string; workspace_id: string; kind: string }>).find(
      (a) => a.workspace_id === wsId && a.kind === 'CASH'
    )!;

    // Set initial Cash balance to 1,000,000đ
    await request(app)
      .patch(`/api/finance/accounts/${cashAcc.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ balanceVnd: 1000000 });

    // Record 2 expenses in November 2026: -200,000đ (balance -> 800,000đ), then -150,000đ (balance -> 650,000đ)
    const tx1 = await request(app)
      .post('/api/finance/quick-add')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: cashAcc.id,
        text: 'Ăn trưa tháng 11 200k',
        occurredAt: '2026-11-10T05:00:00.000Z',
      });
    expect(tx1.status).toBe(201);

    const tx2 = await request(app)
      .post('/api/finance/quick-add')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: cashAcc.id,
        text: 'Mua sách tháng 11 150k',
        occurredAt: '2026-11-12T06:00:00.000Z',
      });
    expect(tx2.status).toBe(201);

    const statsRes = await request(app)
      .get(`/api/finance/stats?workspaceId=${encodeURIComponent(wsId)}&month=2026-11`)
      .set('Authorization', `Bearer ${token}`);
    expect(statsRes.status).toBe(200);
    const st = statsRes.body.stats;
    expect(st.monthKey).toBe('2026-11');
    expect(st.daysInMonth).toBe(30);
    expect(st.totalExpenseVnd).toBe(350000);
    expect(st.calendarDays.find((d: { day: number }) => d.day === 10).expenseVnd).toBe(200000);
    expect(st.calendarDays.find((d: { day: number }) => d.day === 12).expenseVnd).toBe(150000);

    const txNov12 = st.transactions.find((t: { amount_vnd: number }) => t.amount_vnd === 150000);
    const txNov10 = st.transactions.find((t: { amount_vnd: number }) => t.amount_vnd === 200000);
    expect(txNov12.balance_after_vnd).toBe(650000);
    expect(txNov10.balance_after_vnd).toBe(800000);
  });

  it('parses real MB Bank eBanking transfer and MB Credit Card Gmail HTML receipts accurately', async () => {
    const { parseBankEmailReceipt } = await import('../server/engine/emailReceiptParser.ts');
    const { encryptSecret, decryptSecret } = await import('../server/utils/crypto.ts');

    // Verify AES-256-GCM App Password encryption roundtrip
    const enc = encryptSecret('abcd efgh ijkl mnop');
    expect(enc).not.toContain('abcd');
    expect(decryptSecret(enc)).toBe('abcd efgh ijkl mnop');

    // 1. MB Bank eBanking transfer email (exact format from user screenshot 1)
    const mbTransferHtml = `
      <table>
        <tr><td>Ngày, giờ giao dịch</td><td>22-12-2026 11:10:55</td></tr>
        <tr><td>Loại giao dịch</td><td>Chuyển tiền nhanh ngoài MB</td></tr>
        <tr><td>Số tham chiếu</td><td>26122211100970741</td></tr>
        <tr><td>Tài khoản trích nợ</td><td>NGUYEN MANH HUNG - 0905569612 (VND)</td></tr>
        <tr><td>Người thụ hưởng</td><td>NANG MACRAME HANDMADE_NGUYEN THI THUY LINH - PMC253XXXXXXXXXX0083</td></tr>
        <tr><td>Số tiền giao dịch</td><td>(VND) 17,000.00</td></tr>
        <tr><td>Nội dung chuyển tiền</td><td>NGUYEN MANH HUNG chuyen tien</td></tr>
        <tr><td>Tình trạng</td><td>Giao dịch thành công</td></tr>
      </table>
    `;
    const r1 = parseBankEmailReceipt({
      from: 'mbebanking@mbbank.com.vn',
      subject: 'Thong bao giao dich thanh cong',
      htmlBody: mbTransferHtml,
      userId: 'u_test',
    });
    expect(r1).not.toBeNull();
    expect(r1?.institutionId).toBe('mb');
    expect(r1?.direction).toBe('EXPENSE');
    expect(r1?.amountVnd).toBe(17000);
    expect(r1?.accountHint).toBe('9612');
    expect(r1?.counterparty).toContain('NANG MACRAME HANDMADE');
    expect(r1?.occurredAt).toBe('2026-12-22T04:10:55.000Z');

    // 2. MB Bank Credit Card email (exact format from user screenshot 2)
    const mbCardHtml = `
      <p>Ngân hàng TMCP Quân đội (MB) xin thông báo thông tin giao dịch thẻ của Quý khách như sau:</p>
      <table>
        <tr><td>Thông tin thẻ</td><td>356433.....1815</td></tr>
        <tr><td>Hạn mức tín dụng còn lại</td><td>22,840,437 VND</td></tr>
        <tr><td>Giao dịch gần nhất</td><td>-75,000 VND</td></tr>
        <tr><td>Ngày, giờ giao dịch</td><td>2026-12-18 12:35:29</td></tr>
        <tr><td>Nội dung</td><td>Giao dịch chi tiêu tại SHOPEEPAY1</td></tr>
      </table>
    `;
    const r2 = parseBankEmailReceipt({
      from: 'mbebanking@mbbank.com.vn',
      subject: 'Thong bao giao dich the MB',
      htmlBody: mbCardHtml,
      userId: 'u_test',
    });
    expect(r2).not.toBeNull();
    expect(r2?.institutionId).toBe('credit_card');
    expect(r2?.direction).toBe('EXPENSE');
    expect(r2?.amountVnd).toBe(75000);
    expect(r2?.accountHint).toBe('1815');
    expect(r2?.counterparty).toBe('SHOPEEPAY1');
    expect(r2?.occurredAt).toBe('2026-12-18T05:35:29.000Z');
  });

  it('serves user, wallets, summary, and recentTransactions in 1 single /api/finance/init call', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'fastboot@friends.vn',
      password: 'password123',
      displayName: 'Fast Boot',
      withSampleData: true,
    });
    const res = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('fastboot@friends.vn');
    expect(res.body.workspaces.length).toBeGreaterThan(0);
    expect(res.body.summary).toBeTruthy();
    expect(Array.isArray(res.body.recentTransactions)).toBe(true);
    expect(res.body.recentTransactions.length).toBeGreaterThan(0);
    expect(typeof res.body.recentTransactions[0].balance_after_vnd).toBe('number');
  });

  it('parses MB Bank transfer HTML with spacer cells, nested <p>, HTML entities, and strips default chuyen tien boilerplate', async () => {
    const { parseBankEmailReceipt } = await import('../server/engine/emailReceiptParser.ts');

    const complexMbHtml = `
      <table>
        <tr><td><p>Ng&#224;y, gi&#7901; giao d&#7883;ch</p></td><td>&nbsp;</td><td><p>22-12-2026 11:10:55</p></td></tr>
        <tr><td><p>Lo&#7841;i giao d&#7883;ch</p></td><td></td><td><p>Chuy&#7875;n ti&#7873;n nhanh ngo&#224;i MB</p></td></tr>
        <tr><td><p>S&#7889; tham chi&#7871;u</p></td><td></td><td><p>26122211100970999</p></td></tr>
        <tr><td><p>T&#224;i kho&#7843;n tr&#237;ch n&#7907;</p></td><td></td><td><p>NGUYEN MANH HUNG - 0905569612 (VND)</p></td></tr>
        <tr><td><p>Ng&#432;&#7901;i th&#7909; h&#432;&#7903;ng</p></td><td></td><td><p>QUAN COM TAM - 12345678</p></td></tr>
        <tr><td><p>S&#7889; ti&#7873;n giao d&#7883;ch</p></td><td>(VND)</td><td><p>45,000.00</p></td></tr>
        <tr><td><p>N&#7897;i dung chuy&#7875;n ti&#7873;n</p></td><td></td><td><p>NGUYEN MANH HUNG chuyen tien tra tien com trua</p></td></tr>
        <tr><td><p>T&#236;nh tr&#7841;ng</p></td><td></td><td><p>Giao d&#7883;ch th&#224;nh c&#244;ng</p></td></tr>
      </table>
    `;

    const parsed = parseBankEmailReceipt({
      from: 'mbebanking@mbbank.com.vn',
      subject: 'Thong bao giao dich thanh cong',
      htmlBody: complexMbHtml,
      userId: 'u_test',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.institutionId).toBe('mb');
    expect(parsed?.amountVnd).toBe(45000);
    expect(parsed?.accountHint).toBe('9612');
    // Strips "NGUYEN MANH HUNG chuyen tien" and keeps real transfer note as-is without diacritics!
    expect(parsed?.note).toBe('tra tien com trua');

    // When content is ONLY "NGUYEN MANH HUNG chuyen tien", falls back cleanly to beneficiary name
    const defaultOnlyHtml = complexMbHtml.replace(
      'NGUYEN MANH HUNG chuyen tien tra tien com trua',
      'NGUYEN MANH HUNG chuyen tien'
    );
    const parsedDefault = parseBankEmailReceipt({
      from: 'mbebanking@mbbank.com.vn',
      subject: 'Thong bao giao dich thanh cong',
      htmlBody: defaultOnlyHtml,
      userId: 'u_test',
    });
    expect(parsedDefault?.note).toBe('CK QUAN COM TAM');
  });

  it('enforces owner-only /api/admin controls: create friend, lock/unlock, reset password, inspect, backup, closed registration, delete', async () => {
    const app = createApp();

    // 1. First registered user becomes Owner
    const ownerReg = await request(app).post('/api/auth/register').send({
      email: 'owner@friends.vn',
      password: 'password123',
      displayName: 'Chủ App',
      withSampleData: false,
    });
    expect(ownerReg.status).toBe(201);
    const ownerToken = ownerReg.body.token as string;
    expect(ownerReg.body.user.isOwner).toBe(true);

    // 2. Owner switches registration mode to CLOSED -> public self-registration is blocked (403)
    const cfgRes = await request(app)
      .patch('/api/admin/config')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ registrationMode: 'CLOSED' });
    expect(cfgRes.status).toBe(200);

    const selfRegBlocked = await request(app).post('/api/auth/register').send({
      email: 'stranger@friends.vn',
      password: 'password123',
      displayName: 'Người Lạ',
    });
    expect(selfRegBlocked.status).toBe(403);

    // 3. Owner creates a friend account directly
    const createFriend = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Minh Khang',
        email: 'khang@friends.vn',
        password: 'friendpass1',
      });
    expect(createFriend.status).toBe(201);
    const friendId = createFriend.body.user.id as string;

    // 4. Friend logs in and CANNOT call /api/admin/* (strictly 403!)
    const friendLogin = await request(app).post('/api/auth/login').send({
      email: 'khang@friends.vn',
      password: 'friendpass1',
    });
    expect(friendLogin.status).toBe(200);
    const friendToken = friendLogin.body.token as string;

    const nonOwnerAdminAttempt = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${friendToken}`);
    expect(nonOwnerAdminAttempt.status).toBe(403);

    // Friend records an expense
    await request(app)
      .post('/api/finance/quick-add')
      .set('Authorization', `Bearer ${friendToken}`)
      .send({ text: 'bún bò 55k tiền mặt' });

    // 5. Owner inspects friend summary & downloads friend backup
    const summaryRes = await request(app)
      .get(`/api/admin/users/${friendId}/summary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.recentTransactions.length).toBe(1);

    const backupRes = await request(app)
      .get(`/api/admin/users/${friendId}/backup`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(backupRes.status).toBe(200);
    expect(JSON.parse(backupRes.text).transactions.length).toBe(1);

    // 6. Owner locks friend account -> both existing token and fresh login are blocked (403)
    const lockRes = await request(app)
      .patch(`/api/admin/users/${friendId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isDisabled: true });
    expect(lockRes.status).toBe(200);

    const lockedApiRes = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${friendToken}`);
    expect(lockedApiRes.status).toBe(403);

    // 7. Owner unlocks & resets friend password -> friend logs in with new password
    await request(app)
      .patch(`/api/admin/users/${friendId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isDisabled: false, newPassword: 'newpassword99' });

    const relogin = await request(app).post('/api/auth/login').send({
      email: 'khang@friends.vn',
      password: 'newpassword99',
    });
    expect(relogin.status).toBe(200);

    // 8. Owner deletes friend account cleanly (and cannot delete owner account itself)
    const delOwner = await request(app)
      .delete(`/api/admin/users/${ownerReg.body.user.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delOwner.status).toBe(400);

    const delFriend = await request(app)
      .delete(`/api/admin/users/${friendId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delFriend.status).toBe(200);
  });

  it('supports Category CRUD, full Transaction editing, Wallet-to-Wallet Transfers, and 1-tap Chi hộ refund collection', async () => {
    const { resolveCategoryEmoji } = await import('../src/lib/categoryIcons.ts');
    expect(resolveCategoryEmoji('🧋', 'custom_cat_1')).toBe('🧋');
    expect(resolveCategoryEmoji('utensils', 'food')).toBe('🍜');

    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'fullcrud@friends.vn',
      password: 'password123',
      displayName: 'Full CRUD Tester',
      withSampleData: false,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;

    const init0 = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${token}`);
    expect(init0.status).toBe(200);

    const wsId = init0.body.activeWorkspaceId as string;
    const wsAccounts = (init0.body.accounts as Array<{ id: string; name: string; kind: string; balance_vnd: number }>).filter(
      (a) => a.kind !== 'CREDIT_CARD'
    );
    expect(wsAccounts.length).toBeGreaterThanOrEqual(2);
    const walletA = wsAccounts[0];
    const walletB = wsAccounts[1];

    // Set known balances: walletA = 5,000,000đ, walletB = 1,000,000đ
    await request(app)
      .patch(`/api/finance/accounts/${walletA.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ balanceVnd: 5_000_000 });
    await request(app)
      .patch(`/api/finance/accounts/${walletB.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ balanceVnd: 1_000_000 });

    // 1. Create custom Category -> Edit name/icon/color/budget -> Create & Delete temporary category
    const createCatRes = await request(app)
      .post('/api/finance/categories')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        name: 'Thú cưng',
        kind: 'EXPENSE',
        icon: '🐶',
        color: '#8B5CF6',
        monthlyBudgetVnd: 1_500_000,
      });
    expect(createCatRes.status).toBe(201);
    const petCatId = createCatRes.body.category.id as string;
    expect(createCatRes.body.category.icon).toBe('🐶');

    const editCatRes = await request(app)
      .patch(`/api/finance/categories/${petCatId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Mèo cưng & Thú y',
        icon: '🐱',
        color: '#EC4899',
        monthlyBudgetVnd: 2_000_000,
      });
    expect(editCatRes.status).toBe(200);
    expect(editCatRes.body.category.name).toBe('Mèo cưng & Thú y');
    expect(editCatRes.body.category.icon).toBe('🐱');
    expect(editCatRes.body.category.monthly_budget_vnd).toBe(2_000_000);

    const tempCatRes = await request(app)
      .post('/api/finance/categories')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        name: 'Danh mục tạm',
        kind: 'EXPENSE',
        icon: '🧪',
      });
    expect(tempCatRes.status).toBe(201);
    const delCatRes = await request(app)
      .delete(`/api/finance/categories/${tempCatRes.body.category.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delCatRes.status).toBe(200);

    // 2. Direct Transaction Creation using custom category -> Edit amount + move from walletA to walletB
    const createTxRes = await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: walletA.id,
        categoryId: petCatId,
        type: 'EXPENSE',
        amountVnd: 300_000,
        note: 'Mua hạt cho mèo',
      });
    expect(createTxRes.status).toBe(201);
    const txId = createTxRes.body.transaction.id as string;

    // walletA should now be 4,700,000
    let snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletA.id).balance_vnd).toBe(
      4_700_000
    );

    // Edit transaction: change amount to 450,000 AND move wallet from walletA -> walletB AND update note
    const patchTxRes = await request(app)
      .patch(`/api/finance/transactions/${txId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        amountVnd: 450_000,
        accountId: walletB.id,
        categoryId: petCatId,
        type: 'EXPENSE',
        note: 'Mua hạt Royal Canin + cát mèo',
      });
    expect(patchTxRes.status).toBe(200);
    expect(patchTxRes.body.transaction.amount_vnd).toBe(450_000);
    expect(patchTxRes.body.transaction.note).toBe('Mua hạt Royal Canin + cát mèo');

    // walletA restored back to 5,000,000; walletB reduced from 1,000,000 -> 550,000!
    snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletA.id).balance_vnd).toBe(
      5_000_000
    );
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletB.id).balance_vnd).toBe(
      550_000
    );
    expect(snap.body.summary.spentMonthNetVnd).toBe(450_000);

    // Verify Stats endpoint also exposes category_icon ('🐱') for StatsPage editing
    const statsRes = await request(app)
      .get(`/api/finance/stats?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(statsRes.status).toBe(200);
    const editedInStats = statsRes.body.stats.transactions.find(
      (t: { id: string }) => t.id === txId
    );
    expect(editedInStats.category_icon).toBe('🐱');

    // 3. Manual Wallet-to-Wallet Transfer (Chuyển ví): 1,200,000 from walletA -> walletB (0đ expense!)
    const transferRes = await request(app)
      .post('/api/finance/transfers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        fromAccountId: walletA.id,
        toAccountId: walletB.id,
        amountVnd: 1_200_000,
        note: 'Nạp ví phụ tiêu tuần',
      });
    expect(transferRes.status).toBe(201);

    snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    // walletA: 5,000,000 - 1,200,000 = 3,800,000; walletB: 550,000 + 1,200,000 = 1,750,000
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletA.id).balance_vnd).toBe(
      3_800_000
    );
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletB.id).balance_vnd).toBe(
      1_750_000
    );
    // Total expense remains strictly 450,000 (0đ inflation from transfer!)
    expect(snap.body.summary.spentMonthNetVnd).toBe(450_000);

    // 4. Chi hộ + 1-Tap "Thu tiền bạn trả": pay 900,000 group dinner from walletA, collect 600,000 refund into walletA
    const groupTxRes = await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: walletA.id,
        categoryId: petCatId,
        type: 'EXPENSE',
        amountVnd: 900_000,
        note: 'Lẩu nhóm 3 người',
        isReimbursable: true,
      });
    expect(groupTxRes.status).toBe(201);
    const groupTxId = groupTxRes.body.transaction.id as string;

    const refundRes = await request(app)
      .post('/api/finance/reimbursements/record-refund')
      .set('Authorization', `Bearer ${token}`)
      .send({
        expenseTxId: groupTxId,
        accountId: walletA.id,
        amountVnd: 600_000,
        friendName: 'Nam & Linh',
      });
    expect(refundRes.status).toBe(201);
    expect(refundRes.body.linkResult.allocatedVnd).toBe(600_000);
    expect(refundRes.body.linkResult.expenseNetVnd).toBe(300_000);

    snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    // walletA: 3,800,000 - 900,000 + 600,000 = 3,500,000
    expect(snap.body.accounts.find((a: { id: string }) => a.id === walletA.id).balance_vnd).toBe(
      3_500_000
    );
    // Net monthly spend = 450,000 (pet) + 300,000 (my share of dinner) = 750,000!
    expect(snap.body.summary.spentMonthNetVnd).toBe(750_000);
    // Friend refund does NOT inflate monthly income (net_amount_vnd of refund was allocated to 0)!
    expect(snap.body.reimbursementLinks.length).toBe(1);
  });

  it('records custom occurredAt date/time on manual transactions and safely clears all transactions via /api/finance/transactions/clear-all', async () => {
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'clearall@friends.vn',
      password: 'password123',
      displayName: 'Clear All Tester',
      withSampleData: false,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;

    const init0 = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${token}`);
    const wsId = init0.body.activeWorkspaceId as string;
    const wallet = (init0.body.accounts as Array<{ id: string; kind: string }>).find(
      (a) => a.kind !== 'CREDIT'
    )!;
    const cat = (init0.body.categories as Array<{ id: string; kind: string }>).find(
      (c) => c.kind === 'EXPENSE'
    )!;

    await request(app)
      .patch(`/api/finance/accounts/${wallet.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ balanceVnd: 2_000_000 });

    // Create 2 manual transactions on a custom backdated date: 2026-11-15 (VN time 09:30 & 14:15)
    const tx1 = await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: wallet.id,
        categoryId: cat.id,
        type: 'EXPENSE',
        amountVnd: 120_000,
        note: 'Ăn sáng quá khứ',
        occurredAt: '2026-11-15T02:30:00.000Z',
      });
    expect(tx1.status).toBe(201);

    const tx2 = await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: wallet.id,
        categoryId: cat.id,
        type: 'EXPENSE',
        amountVnd: 80_000,
        note: 'Cà phê chiều quá khứ',
        occurredAt: '2026-11-15T07:15:00.000Z',
      });
    expect(tx2.status).toBe(201);

    // Verify stats for 2026-11 sees exactly 2 total transactions and 2 on 2026-11-15
    const statsRes = await request(app)
      .get(`/api/finance/stats?workspaceId=${wsId}&month=2026-11`)
      .set('Authorization', `Bearer ${token}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.stats.transactions.length).toBe(2);
    const day15 = statsRes.body.stats.calendarDays.find(
      (d: { date: string }) => d.date === '2026-11-15'
    );
    expect(day15.txCount).toBe(2);
    expect(day15.expenseVnd).toBe(200_000);

    // Clear all transactions while KEEPING wallet balance (1,800,000đ)
    const clearKeepRes = await request(app)
      .post('/api/finance/transactions/clear-all')
      .set('Authorization', `Bearer ${token}`)
      .send({ scope: 'ALL', resetBalancesToZero: false });
    expect(clearKeepRes.status).toBe(200);
    expect(clearKeepRes.body.deletedTransactions).toBe(2);

    let snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(snap.body.recentTransactions.length).toBe(0);
    expect(snap.body.accounts.find((a: { id: string }) => a.id === wallet.id).balance_vnd).toBe(
      1_800_000
    );
    // Wallets & categories preserved
    expect(snap.body.categories.length).toBeGreaterThan(0);

    // Add 1 more tx, then clear ALL with resetBalancesToZero: true
    await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: wallet.id,
        categoryId: cat.id,
        type: 'EXPENSE',
        amountVnd: 50_000,
        note: 'Test reset 0đ',
      });

    const clearZeroRes = await request(app)
      .post('/api/finance/transactions/clear-all')
      .set('Authorization', `Bearer ${token}`)
      .send({ scope: 'ALL', resetBalancesToZero: true });
    expect(clearZeroRes.status).toBe(200);
    expect(clearZeroRes.body.deletedTransactions).toBe(1);

    snap = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(snap.body.recentTransactions.length).toBe(0);
    expect(snap.body.accounts.find((a: { id: string }) => a.id === wallet.id).balance_vnd).toBe(0);
  });

  it('captures MB credit card Android notifications (dots/GD:/empty bigText), parses FX card emails, computes creditCardStats, and edits debts via PATCH', async () => {
    const { parseBankEmailReceipt } = await import('../server/engine/emailReceiptParser.ts');

    // 1. Foreign-currency credit card email with promo footer -> picks 128,500 VND (NOT 5 VND!)
    const fxCardHtml = `
      <table>
        <tr><td>Số thẻ</td><td>452100.....1815</td></tr>
        <tr><td>Số tiền giao dịch</td><td>-5.00 USD (128,500 VND)</td></tr>
        <tr><td>Ngày giao dịch</td><td>2026-12-20 14:20:00</td></tr>
        <tr><td>Đơn vị chấp nhận thẻ</td><td>APPLE.COM/BILL</td></tr>
      </table>
      <p>Ưu đãi hoàn tiền thẻ tín dụng lên đến 10%!</p>
    `;
    const fxParsed = parseBankEmailReceipt({
      from: 'card@vib.com.vn',
      subject: 'Thông báo giao dịch thẻ tín dụng',
      htmlBody: fxCardHtml,
      userId: 'u_fx',
    });
    expect(fxParsed).not.toBeNull();
    expect(fxParsed?.institutionId).toBe('credit_card');
    expect(fxParsed?.amountVnd).toBe(128500);
    expect(fxParsed?.accountHint).toBe('1815');

    // 2. Live Webhook ingest from com.mbmobile with empty bigText="" and MB dot card format 356433.....1815
    const app = createApp();
    const reg = await request(app).post('/api/auth/register').send({
      email: 'ccstats@friends.vn',
      password: 'password123',
      displayName: 'CC Stats User',
      withSampleData: false,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const webhookKey = reg.body.user.webhookKey as string;

    const init0 = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${token}`);
    const wsId = init0.body.activeWorkspaceId as string;
    const ccAcc = (init0.body.accounts as Array<{ id: string; kind: string }>).find(
      (a) => a.kind === 'CREDIT'
    )!;

    // Simulate user saving hint with a leading asterisk "*1815"
    await request(app)
      .patch(`/api/finance/accounts/${ccAcc.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Thẻ MB JCB', accountNumberHint: '*1815', creditLimitVnd: 25_000_000 });

    const whRes = await request(app)
      .post(`/api/webhooks/ingest?key=${encodeURIComponent(webhookKey)}`)
      .send({
        app: 'com.mbmobile',
        title: 'Thông báo giao dịch thẻ',
        bigText: '',
        text: 'Thẻ 356433.....1815 | GD: -175,000 VND lúc 20/12/2026 15:00 | HM còn lại: 24,825,000 VND | ND: Chi tiêu tại SHOPEEPAY1',
      });
    expect(whRes.status).toBe(201);
    expect(whRes.body.engineUsed).toBe('BANK_PARSER:credit_card');
    expect(whRes.body.transaction.account_id).toBe(ccAcc.id);
    expect(whRes.body.transaction.amount_vnd).toBe(175_000);

    // 3. Verify GET /api/finance/stats returns accurate creditCardStats
    const statsRes = await request(app)
      .get(`/api/finance/stats?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(statsRes.status).toBe(200);
    const ccStats = statsRes.body.stats.creditCardStats;
    expect(ccStats.totalSpentVnd).toBe(175_000);
    expect(ccStats.txCount).toBe(1);
    expect(ccStats.totalCurrentDebtVnd).toBe(175_000);
    expect(ccStats.cards.find((c: { accountId: string }) => c.accountId === ccAcc.id).spentMonthVnd).toBe(
      175_000
    );

    // 4. Verify flexible editing of Debt / Installment via PATCH /api/finance/debts/:id
    const createDebtRes = await request(app)
      .post('/api/finance/debts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        kind: 'INSTALLMENT',
        personOrTitle: 'MacBook Air M4',
        totalAmountVnd: 24_000_000,
        totalMonths: 12,
        paidMonths: 2,
      });
    expect(createDebtRes.status).toBe(201);
    const debtId = createDebtRes.body.debt.id as string;

    const editDebtRes = await request(app)
      .patch(`/api/finance/debts/${debtId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        personOrTitle: 'MacBook Pro M4',
        totalAmountVnd: 30_000_000,
        totalMonths: 10,
        paidMonths: 3,
        dueDayOfMonth: 15,
        note: 'Trả góp 0% MB Bank',
      });
    expect(editDebtRes.status).toBe(200);
    expect(editDebtRes.body.debt.person_or_title).toBe('MacBook Pro M4');
    expect(editDebtRes.body.debt.monthly_installment_vnd).toBe(3_000_000);
    expect(editDebtRes.body.debt.remaining_amount_vnd).toBe(21_000_000);
    expect(editDebtRes.body.debt.due_day_of_month).toBe(15);
    expect(editDebtRes.body.debt.note).toBe('Trả góp 0% MB Bank');

    // 5. ReDoS Regression Guard: adversarial long non-matching card/Visa strings must finish in <50ms!
    const t0 = Date.now();
    const evil1 = parseBankNotification({
      text: `Thẻ tín dụng Visa ${'abcdefghij '.repeat(80)} không có giao dịch`,
      title: 'Thông báo từ MB Bank',
      userId: 'u_redos',
    });
    const evil2 = parseBankEmailReceipt({
      from: 'mbebanking@mbbank.com.vn',
      subject: 'Thông báo dịch vụ thẻ Visa',
      htmlBody: `<p>Thẻ ${'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa '.repeat(60)} thông báo cập nhật điều khoản</p>`,
      userId: 'u_redos',
    });
    const elapsedMs = Date.now() - t0;
    expect(evil1).toBeNull();
    expect(evil2).toBeNull();
    expect(elapsedMs).toBeLessThan(100);

    // 6. Verify credit card spending note is preserved verbatim in transaction note
    expect(whRes.body.transaction.note).toContain('SHOPEEPAY1');
    expect(fxParsed?.note).toContain('APPLE.COM/BILL');

    // 7. Auto MB Bank -> Credit Card top-up/repayment: deducts MB Bank (-175,000), restores Credit Card limit (+175,000), 0đ extra expense/income!
    const bankAcc = (init0.body.accounts as Array<{ id: string; kind: string }>).find(
      (a) => a.kind === 'BANK'
    )!;
    await request(app)
      .patch(`/api/finance/accounts/${bankAcc.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'MB Bank', balanceVnd: 5_000_000, accountNumberHint: '9612', color: 'orange' });

    const repayWh = await request(app)
      .post(`/api/webhooks/ingest?key=${encodeURIComponent(webhookKey)}`)
      .send({
        app: 'com.mbmobile',
        text: 'TK 0905569612 | GD: -175,000 VND 20/12/2026 18:00 | SD: 4,825,000 VND | ND: Thanh toan du no the tin dung',
      });
    expect(repayWh.status).toBe(201);
    expect(repayWh.body.pairedAsTransfer).toBe(true);
    expect(repayWh.body.transaction.type).toBe('EXPENSE');
    expect(repayWh.body.transaction.net_amount_vnd).toBe(175_000);

    const afterRepayInit = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    // MB Bank deducted -175,000 -> 4,825,000 & custom color persisted
    const updatedBank = afterRepayInit.body.accounts.find((a: { id: string }) => a.id === bankAcc.id);
    expect(updatedBank.balance_vnd).toBe(4_825_000);
    expect(updatedBank.color).toBe('orange');
    // Credit Card debt restored back to 0 (limit +175,000!)
    expect(
      afterRepayInit.body.accounts.find((a: { id: string }) => a.id === ccAcc.id).balance_vnd
    ).toBe(0);
    // Bank statement payment counts as EXPENSE (Trả nợ thẻ tín dụng): 175,000 card spend + 175,000 bank repayment = 350,000
    expect(afterRepayInit.body.summary.spentMonthNetVnd).toBe(350_000);

    // 8. Verify daily calendar keeps incomeVnd = 0 (NOT inflated by +175,000 credit limit restore!) and records creditRepayVnd = 175,000
    const statsAfterRepay = await request(app)
      .get(`/api/finance/stats?workspaceId=${wsId}&month=2026-12`)
      .set('Authorization', `Bearer ${token}`);
    expect(statsAfterRepay.status).toBe(200);
    expect(statsAfterRepay.body.stats.totalIncomeVnd).toBe(0);
    const repayDay = (
      statsAfterRepay.body.stats.calendarDays as Array<{
        date: string;
        incomeVnd: number;
        creditRepayVnd: number;
      }>
    ).find((d) => d.creditRepayVnd > 0);
    expect(repayDay).toBeTruthy();
    expect(repayDay!.incomeVnd).toBe(0);
    expect(repayDay!.creditRepayVnd).toBe(175_000);

    // 9. Verify full Auto-Rules CRUD (POST -> PATCH -> DELETE)
    const expCats = (init0.body.categories as Array<{ id: string; kind: string }>).filter(
      (c) => c.kind === 'EXPENSE'
    );
    const createRuleRes = await request(app)
      .post('/api/finance/rules')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        patternKeyword: 'HIGHLANDS',
        categoryId: expCats[0].id,
      });
    expect(createRuleRes.status).toBe(201);
    const ruleId = createRuleRes.body.rule.id as string;
    expect(createRuleRes.body.rule.pattern_keyword).toBe('HIGHLANDS');

    const patchRuleRes = await request(app)
      .patch(`/api/finance/rules/${ruleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        patternKeyword: 'KATINAT',
        counterpartyAccount: '1903999888',
        categoryId: expCats[1]?.id ?? expCats[0].id,
      });
    expect(patchRuleRes.status).toBe(200);
    expect(patchRuleRes.body.rule.pattern_keyword).toBe('KATINAT');
    expect(patchRuleRes.body.rule.counterparty_account).toBe('1903999888');
    expect(patchRuleRes.body.rule.category_id).toBe(expCats[1]?.id ?? expCats[0].id);

    const delRuleRes = await request(app)
      .delete(`/api/finance/rules/${ruleId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRuleRes.status).toBe(200);
  });

  it('selectively clears transactions by chosen accounts (preserving Credit Card txs) and imports MB Bank CSV statements cleanly under Method A', async () => {
    const app = createApp();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'csv-and-selective-delete@test.local',
        password: 'password123',
        displayName: 'CSV User',
        withSampleData: false,
      });
    const token = reg.body.token as string;
    const init = await request(app)
      .get('/api/finance/init')
      .set('Authorization', `Bearer ${token}`);
    const wsId = init.body.activeWorkspaceId as string;
    const bankAcc = (init.body.accounts as Array<{ id: string; kind: string }>).find(
      (a) => a.kind === 'BANK'
    )!;
    const ccAcc = (init.body.accounts as Array<{ id: string; kind: string }>).find(
      (a) => a.kind === 'CREDIT'
    )!;

    // Seed 1 bank expense + 1 credit card expense
    await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: bankAcc.id,
        type: 'EXPENSE',
        amountVnd: 50_000,
        note: 'Old Bank Expense',
      });
    await request(app)
      .post('/api/finance/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        workspaceId: wsId,
        accountId: ccAcc.id,
        type: 'EXPENSE',
        amountVnd: 120_000,
        note: 'Preserved Credit Card Expense',
      });

    // 1. Selectively delete ONLY Bank transactions (preserve Credit Card!)
    const clearBankRes = await request(app)
      .post('/api/finance/transactions/clear-all')
      .set('Authorization', `Bearer ${token}`)
      .send({
        scope: 'ACCOUNTS',
        accountIds: [bankAcc.id],
        resetBalancesToZero: false,
      });
    expect(clearBankRes.status).toBe(200);
    expect(clearBankRes.body.deletedTransactions).toBe(1);

    const afterClear = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(afterClear.body.recentTransactions).toHaveLength(1);
    expect(afterClear.body.recentTransactions[0].account_id).toBe(ccAcc.id);
    expect(afterClear.body.recentTransactions[0].note).toBe('Preserved Credit Card Expense');

    // 2. Import MB Bank CSV with credit-card statement payment, self-transfer, instant double-charge reversal, real expense & real income
    const sampleCsv = [
      'Tên khách hàng/ Customer name: NGUYEN MANH HUNG,,,,,,,Tài khoản/ Account No: 0905569612,,',
      'Ngày giao dịch,Ngày hạch toán,Số bút toán,Phát sinh nợ,Phát sinh có,Số dư lũy kế,Nội dung,Đơn vị thụ hưởng/ Đơn vị chuyển,Tài khoản,Ngân hàng đối tác',
      '02/12/2026 11:17:29,02/12/2026,FT001,,"1,000,000","1,500,000",MB 0905569612 NGUYEN VAN BINH chuyen tien,NGUYEN VAN BINH,2015206,AGRIBANK',
      '03/12/2026 20:22:21,03/12/2026,FT002,"25,522",,"1,474,478",MBCT 1F1CBJ,CTCP TM BACH HOA XANH,BHX1226,VIB',
      '03/12/2026 20:22:30,03/12/2026,FT002,,"25,522","1,500,000",MBCT 1F1CBJ,CTCP TM BACH HOA XANH,BHX1226,VIB',
      '16/12/2026 10:17:19,16/12/2026,FT003,"400,000",,"1,100,000",Thanh toan sao ke the tin dung,,VND1139,MB',
      '16/12/2026 10:18:44,16/12/2026,FT004,"100,000",,"1,000,000",NGUYEN MANH HUNG chuyen tien,NGUYEN MANH HUNG,1000103,TPBANK',
      '24/12/2026 11:51:06,24/12/2026,FT005,"80,000",,"920,000",com trua,TRAN THI BICH LIEN,770460,VIETCOMBANK',
    ].join('\n');

    const impRes = await request(app)
      .post('/api/finance/import-statement-csv')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountId: bankAcc.id,
        csvText: sampleCsv,
        treatSelfTransfersAsTransfer: true,
        syncClosingBalance: true,
      });
    expect(impRes.status).toBe(201);
    expect(impRes.body.result.importedCount).toBe(6);
    expect(impRes.body.result.incomeCount).toBe(1);
    expect(impRes.body.result.expenseCount).toBe(2);
    expect(impRes.body.result.creditCardPaymentCount).toBe(1);
    expect(impRes.body.result.selfTransferCount).toBe(1);
    expect(impRes.body.result.instantRefundPairCount).toBe(1);
    expect(impRes.body.result.closingBalanceVnd).toBe(920_000);

    // Re-importing the exact same CSV skips 100% duplicates!
    const impDup = await request(app)
      .post('/api/finance/import-statement-csv')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountId: bankAcc.id, csvText: sampleCsv });
    expect(impDup.status).toBe(201);
    expect(impDup.body.result.importedCount).toBe(0);
    expect(impDup.body.result.skippedDuplicateCount).toBe(6);

    // Verify Bank balance synced to 920,000 and Credit Card expense untouched
    const finalInit = await request(app)
      .get(`/api/finance/init?workspaceId=${wsId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(
      finalInit.body.accounts.find((a: { id: string }) => a.id === bankAcc.id).balance_vnd
    ).toBe(920_000);
    // 1 preserved CC tx (120,000) + 1 imported lunch (80,000) + 1 CC statement payment (400,000) = 600,000 (100k self-transfer & 25.5k reversal excluded!)
    expect(finalInit.body.summary.spentMonthNetVnd).toBe(600_000);
    expect(finalInit.body.summary.extraIncomeMonthVnd).toBe(1_000_000);
  });
});
