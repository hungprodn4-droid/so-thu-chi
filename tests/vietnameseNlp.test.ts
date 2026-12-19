import { describe, expect, it } from 'vitest';
import { parseVietnameseExpenseText } from '../server/engine/vietnameseNlp.ts';

describe('Vietnamese Natural Language Expense Parser', () => {
  it('parses everyday shorthand Vietnamese phrases ("phở 45k tiền mặt")', () => {
    const r = parseVietnameseExpenseText('phở 45k tiền mặt');
    expect(r).not.toBeNull();
    expect(r?.amountVnd).toBe(45000);
    expect(r?.direction).toBe('EXPENSE');
    expect(r?.institutionId).toBe('cash');
    expect(r?.note.toLowerCase()).toContain('phở');
  });

  it('parses slang and compound million expressions ("3tr5", "25 củ", "60 cành")', () => {
    const r1 = parseVietnameseExpenseText('đổ xăng 60 cành momo');
    expect(r1?.amountVnd).toBe(60000);
    expect(r1?.institutionId).toBe('momo');

    const r2 = parseVietnameseExpenseText('trả tiền nhà 3tr5 vcb');
    expect(r2?.amountVnd).toBe(3500000);
    expect(r2?.institutionId).toBe('vcb');
    expect(r2?.direction).toBe('EXPENSE');

    const r3 = parseVietnameseExpenseText('nhận lương 25 củ tcb');
    expect(r3?.amountVnd).toBe(25000000);
    expect(r3?.institutionId).toBe('tcb');
    expect(r3?.direction).toBe('INCOME');
  });

  it('detects group advance reimbursable expenses and friend refund hints', () => {
    const groupAdv = parseVietnameseExpenseText('ăn nướng nhóm 1tr2 chi hộ vcb');
    expect(groupAdv?.amountVnd).toBe(1200000);
    expect(groupAdv?.direction).toBe('EXPENSE');
    expect(groupAdv?.isReimbursable).toBe(true);

    const friendRefund = parseVietnameseExpenseText('Nam chuyển trả tiền ăn 250k momo');
    expect(friendRefund?.amountVnd).toBe(250000);
    expect(friendRefund?.direction).toBe('INCOME');
    expect(friendRefund?.isRefundHint).toBe(true);
  });
});
