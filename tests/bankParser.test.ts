import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, setDbForTesting } from '../server/db/schema.ts';
import {
  getActiveParserConfig,
  parseBankNotification,
  resetParserConfigToDiskDefault,
  updateActiveParserConfig,
} from '../server/engine/bankParser.ts';

describe('Remote-Config Vietnamese Bank & E-Wallet Parser', () => {
  beforeEach(() => {
    const db = createDatabase(':memory:');
    setDbForTesting(db);
    resetParserConfigToDiskDefault();
  });

  it('parses Vietcombank SMS & Digibank notifications accurately', () => {
    const res = parseBankNotification({
      text: 'SD TK 0071001234567 -45,000VND luc 12:15 15/12/2026. SD 12,450,000VND. Ref MBVCB.781293.HIGHLANDS COFFEE Q1',
      packageName: 'com.VCB',
      userId: 'u1',
    });

    expect(res).not.toBeNull();
    expect(res?.institutionId).toBe('vcb');
    expect(res?.direction).toBe('EXPENSE');
    expect(res?.amountVnd).toBe(45000);
    expect(res?.balanceAfterVnd).toBe(12450000);
    expect(res?.accountHint).toBe('4567');
    expect(res?.note).toContain('HIGHLANDS COFFEE');
  });

  it('parses Techcombank, MB Bank, ACB, BIDV, VPBank, and TPBank notifications', () => {
    const tcb = parseBankNotification({
      text: 'Tài khoản 19036123456011 vừa giảm 500,000 VND vào 15/12/2026 14:02. Số dư: 7,820,000 VND. Nội dung: NAP VI MOMO',
      packageName: 'vn.com.techcombank.bb.app',
    });
    expect(tcb?.institutionId).toBe('tcb');
    expect(tcb?.direction).toBe('EXPENSE');
    expect(tcb?.amountVnd).toBe(500000);
    expect(tcb?.accountHint).toBe('6011');

    const mb = parseBankNotification({
      text: 'TK 0987654321|GD: +250,000VND 15/12/26 20:15|SD: 5,660,000VND|ND: MINH TRA TIEN LAU',
      packageName: 'com.mbmobile',
    });
    expect(mb?.institutionId).toBe('mbbank');
    expect(mb?.direction).toBe('INCOME');
    expect(mb?.amountVnd).toBe(250000);
    expect(mb?.balanceAfterVnd).toBe(5660000);

    const acb = parseBankNotification({
      text: 'ACB: TK 12345678(VND) - 120,000 luc 15/12/2026 18:10. SD: 9,100,000. GD: WINMART THANH TOAN',
    });
    expect(acb?.institutionId).toBe('acb');
    expect(acb?.amountVnd).toBe(120000);

    const tp = parseBankNotification({
      text: '(TPBank): 15/12/26;13:05 TK: xxxx4567;PS:-60,000VND;SD: 3,420,000VND;ND: PETROLIMEX DO XANG',
    });
    expect(tp?.institutionId).toBe('tpbank');
    expect(tp?.amountVnd).toBe(60000);
  });

  it('parses MoMo, ZaloPay, and ShopeePay e-wallet notifications', () => {
    const momoPay = parseBankNotification({
      text: 'Bạn vừa thanh toán 60.000đ cho Petrolimex qua Ví MoMo. Số dư ví: 840.000đ.',
      packageName: 'com.mservice.momotransfer',
    });
    expect(momoPay?.institutionId).toBe('momo');
    expect(momoPay?.direction).toBe('EXPENSE');
    expect(momoPay?.amountVnd).toBe(60000);
    expect(momoPay?.counterparty).toBe('Petrolimex');

    const momoIn = parseBankNotification({
      text: 'Bạn vừa nhận 250.000đ từ Trần Hoàng Nam trên MoMo. Lời nhắn: trả tiền ăn lẩu tối qua. Số dư: 1.150.000đ.',
    });
    expect(momoIn?.institutionId).toBe('momo');
    expect(momoIn?.direction).toBe('INCOME');
    expect(momoIn?.amountVnd).toBe(250000);
    expect(momoIn?.counterparty).toBe('Trần Hoàng Nam');

    const zl = parseBankNotification({
      text: 'ZaloPay: Thanh toán thành công 52.000đ cho Highlands Coffee. Số dư Ví: 420.000đ.',
    });
    expect(zl?.institutionId).toBe('zalopay');
    expect(zl?.amountVnd).toBe(52000);

    const sp = parseBankNotification({
      text: 'ShopeePay: Thanh toán thành công 135.000đ cho đơn hàng Shopee. Số dư ví: 310.000đ.',
    });
    expect(sp?.institutionId).toBe('shopeepay');
    expect(sp?.amountVnd).toBe(135000);
  });

  it('supports hot-reloading remote parser configuration without restarting app', () => {
    const base = getActiveParserConfig();
    const customConfig = {
      ...base,
      version: '2026.12.99-hotfix',
      institutions: [
        ...base.institutions,
        {
          id: 'neobank_vn',
          name: 'NeoBank VN',
          kind: 'BANK' as const,
          packageNames: ['vn.neobank.app'],
          senderAliases: ['NeoBank'],
          patterns: [
            {
              name: 'NeoBank Custom Syntax',
              regex: 'NEOBANK\\s*(?<sign>[+-])(?<amount>[\\d.]+)VND\\s*MSG:(?<note>.+)$',
              flags: 'i',
            },
          ],
        },
      ],
    };

    updateActiveParserConfig(customConfig);

    const parsed = parseBankNotification({
      text: 'NEOBANK -77.000VND MSG:CA PHE SANG',
      packageName: 'vn.neobank.app',
    });

    expect(parsed?.institutionId).toBe('neobank_vn');
    expect(parsed?.amountVnd).toBe(77000);
    expect(parsed?.direction).toBe('EXPENSE');
  });
});
