import type { DbInstance } from '../db/schema.ts';
import { categorizeTransaction } from './categorizer.ts';
import { generateId } from '../utils/crypto.ts';

export interface IngestTransactionInput {
  userId: string;
  workspaceId?: string;
  accountId?: string;
  institutionId?: string | null;
  accountHint?: string | null;
  categoryId?: string | null;
  direction: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  amountVnd: number;
  balanceAfterVnd?: number | null;
  counterparty?: string | null;
  counterpartyAccount?: string | null;
  note: string;
  rawSourceText?: string | null;
  source: 'WEBHOOK' | 'TELEGRAM' | 'NLP' | 'MANUAL' | 'RECONCILE' | 'DEMO';
  occurredAt?: string;
  dedupHash?: string | null;
  isReimbursable?: boolean;
  expectedSelfShareVnd?: number | null;
  isTransferHint?: boolean;
  isRefundHint?: boolean;
  forceConfirmed?: boolean;
  skipBalanceUpdate?: boolean;
}

export interface IngestResult {
  duplicate: boolean;
  pairedAsTransfer: boolean;
  pairedWithTransactionId: string | null;
  suggestedReimbursableExpenseId: string | null;
  transaction: Record<string, unknown>;
}

const TRANSFER_PAIR_WINDOW_MINUTES = 15;

export function ensureCreditRepayCategory(
  db: DbInstance,
  userId: string,
  workspaceId: string
): string {
  const existing = db
    .prepare(
      `SELECT id FROM categories
       WHERE user_id = ? AND workspace_id = ? AND slug = 'credit_repay' AND kind = 'EXPENSE'
       LIMIT 1`
    )
    .get(userId, workspaceId) as { id: string } | undefined;
  if (existing) return existing.id;

  const id = generateId('cat');
  db.prepare(
    `INSERT INTO categories (id, user_id, workspace_id, slug, name, kind, icon, color, monthly_budget_vnd)
     VALUES (?, ?, ?, 'credit_repay', 'Trả nợ thẻ tín dụng', 'EXPENSE', 'credit-card', '#4f46e5', 0)`
  ).run(id, userId, workspaceId);
  return id;
}

function resolveAccountAndWorkspace(
  db: DbInstance,
  input: IngestTransactionInput
): { accountId: string; workspaceId: string; accountName: string } {
  if (input.accountId) {
    const acc = db
      .prepare('SELECT id, workspace_id, name FROM accounts WHERE id = ? AND user_id = ?')
      .get(input.accountId, input.userId) as
      | { id: string; workspace_id: string; name: string }
      | undefined;
    if (acc) {
      return { accountId: acc.id, workspaceId: acc.workspace_id, accountName: acc.name };
    }
  }

  const allAccounts = db
    .prepare(
      `SELECT a.id, a.workspace_id, a.name, a.kind, a.institution_id, a.account_number_hint, w.is_default
       FROM accounts a
       JOIN workspaces w ON w.id = a.workspace_id
       WHERE a.user_id = ?
       ORDER BY w.is_default DESC, a.created_at ASC`
    )
    .all(input.userId) as Array<{
    id: string;
    workspace_id: string;
    name: string;
    kind: string;
    institution_id: string | null;
    account_number_hint: string | null;
    is_default: number;
  }>;

  if (allAccounts.length === 0) {
    throw new Error('Không tìm thấy tài khoản/ví nào cho người dùng này.');
  }

  const scoped = input.workspaceId
    ? allAccounts.filter((a) => a.workspace_id === input.workspaceId)
    : allAccounts;
  const pool = scoped.length > 0 ? scoped : allAccounts;

  const digitsOnly = (s: string | null | undefined): string =>
    (s ?? '').replace(/[^\d]/g, '');
  const inputHintDigits = digitsOnly(input.accountHint);

  // 1. Exact institution + last-4 account hint match (crucial when user has Personal VCB + Business VCB!)
  if (input.institutionId && inputHintDigits.length >= 4) {
    const exactHint = allAccounts.find((a) => {
      const accDigits = digitsOnly(a.account_number_hint);
      const sameInst =
        a.institution_id === input.institutionId ||
        (input.institutionId === 'credit_card' && a.kind === 'CREDIT');
      return sameInst && accDigits.length >= 4 && inputHintDigits.endsWith(accDigits);
    });
    if (exactHint) {
      return {
        accountId: exactHint.id,
        workspaceId: exactHint.workspace_id,
        accountName: exactHint.name,
      };
    }
  }

  // 1b. Last-4 account hint match (covers custom user-added banks/cards where institution_id wasn't pre-filled)
  if (inputHintDigits.length >= 4) {
    const hintOnly = allAccounts.find((a) => {
      const accDigits = digitsOnly(a.account_number_hint);
      return accDigits.length >= 4 && inputHintDigits.endsWith(accDigits);
    });
    if (hintOnly) {
      return {
        accountId: hintOnly.id,
        workspaceId: hintOnly.workspace_id,
        accountName: hintOnly.name,
      };
    }
  }

  // 1c. Credit card transactions MUST route to a CREDIT account if one exists (never silently drop into Cash/Bank!)
  if (input.institutionId === 'credit_card') {
    const creditAcc =
      pool.find((a) => a.kind === 'CREDIT') ??
      allAccounts.find((a) => a.kind === 'CREDIT');
    if (creditAcc) {
      return {
        accountId: creditAcc.id,
        workspaceId: creditAcc.workspace_id,
        accountName: creditAcc.name,
      };
    }
  }

  // 2. Institution match (or account name containing the bank/wallet keyword)
  if (input.institutionId) {
    const instLower = input.institutionId.toLowerCase();
    const instMatch =
      pool.find((a) => a.institution_id === input.institutionId) ??
      allAccounts.find((a) => a.institution_id === input.institutionId) ??
      pool.find((a) => a.name.toLowerCase().includes(instLower)) ??
      allAccounts.find((a) => a.name.toLowerCase().includes(instLower));
    if (instMatch) {
      return {
        accountId: instMatch.id,
        workspaceId: instMatch.workspace_id,
        accountName: instMatch.name,
      };
    }
  }

  // 3. Fallback: cash for quick NLP/Manual small entries, or first account in pool
  const fallback =
    (input.source === 'NLP'
      ? pool.find((a) => a.kind === 'CASH') ?? pool[0]
      : pool[0]) ?? allAccounts[0]!;

  return {
    accountId: fallback.id,
    workspaceId: fallback.workspace_id,
    accountName: fallback.name,
  };
}

export function ingestAndCleanTransaction(
  db: DbInstance,
  input: IngestTransactionInput
): IngestResult {
  if (input.amountVnd <= 0 || !Number.isFinite(input.amountVnd)) {
    throw new Error('Số tiền giao dịch phải lớn hơn 0đ.');
  }

  // 1. Idempotency / Deduplication check
  if (input.dedupHash) {
    const existing = db
      .prepare('SELECT * FROM transactions WHERE user_id = ? AND dedup_hash = ?')
      .get(input.userId, input.dedupHash) as Record<string, unknown> | undefined;

    if (existing) {
      return {
        duplicate: true,
        pairedAsTransfer: Boolean(existing.transfer_pair_id),
        pairedWithTransactionId: null,
        suggestedReimbursableExpenseId: null,
        transaction: existing,
      };
    }
  }

  const resolved = resolveAccountAndWorkspace(db, input);
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const nowIso = new Date().toISOString();

  // 2. Categorization & Confidence scoring
  let categoryId = input.categoryId ?? null;
  let confidence = 1.0;
  let reviewStatus: 'CONFIRMED' | 'NEEDS_REVIEW' = 'CONFIRMED';

  if (input.direction !== 'TRANSFER') {
    if (!categoryId) {
      const catRes = categorizeTransaction(db, {
        userId: input.userId,
        workspaceId: resolved.workspaceId,
        direction: input.direction,
        amountVnd: input.amountVnd,
        note: input.note,
        counterparty: input.counterparty,
        counterpartyAccount: input.counterpartyAccount,
        occurredAt,
        source: input.source,
        isTransferHint: input.isTransferHint,
        isRefundHint: input.isRefundHint,
      });
      categoryId = catRes.categoryId;
      confidence = catRes.confidence;
      reviewStatus = input.forceConfirmed ? 'CONFIRMED' : catRes.reviewStatus;
    } else if (!input.forceConfirmed && (input.isTransferHint || input.isRefundHint)) {
      reviewStatus = 'NEEDS_REVIEW';
      confidence = 0.7;
    }
  }

  const txId = generateId('tx');
  let finalType: 'EXPENSE' | 'INCOME' | 'TRANSFER' = input.direction;
  let netAmountVnd = input.direction === 'TRANSFER' ? 0 : Math.round(input.amountVnd);
  let transferPairId: string | null = null;
  let pairedWithId: string | null = null;
  let finalNote = input.note;
  const mirrorRef: { tx: Record<string, unknown> | null } = { tx: null };

  const resolvedAccMeta = db
    .prepare('SELECT id, kind, name FROM accounts WHERE id = ? AND user_id = ?')
    .get(resolved.accountId, input.userId) as { id: string; kind: string; name: string } | undefined;

  const normSignal = `${input.note ?? ''} ${input.counterparty ?? ''} ${input.rawSourceText ?? ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  const isCardRepaymentCue =
    /(?:thanh\s*toan\s*(?:du\s*no\s*|sao\s*ke\s*)?the|tra\s*(?:no|sao\s*ke)\s*the|nop\s*tien\s*(?:vao\s*)?the|nap\s*(?:tien\s*)?(?:vao\s*)?the\s*(?:tin\s*dung)?|thanh\s*toan\s*du\s*no\s*the|tra\s*the\s*tin\s*dung|credit\s*card\s*payment)/i.test(
      normSignal
    );

  const runAtomic = db.transaction(() => {
    const txMs = new Date(occurredAt).getTime();
    const roundedAmt = Math.round(input.amountVnd);

    // 3a. If a Credit Card repayment credit (+X) arrives AFTER we already auto-created a mirror TRANSFER leg on that CREDIT account, skip duplicate!
    if (resolvedAccMeta?.kind === 'CREDIT' && input.direction === 'INCOME' && isCardRepaymentCue) {
      const twoHrMin = new Date(txMs - 2 * 60 * 60 * 1000).toISOString();
      const twoHrMax = new Date(txMs + 2 * 60 * 60 * 1000).toISOString();
      const existingTransferOnCard = db
        .prepare(
          `SELECT * FROM transactions
           WHERE user_id = ?
             AND account_id = ?
             AND type = 'TRANSFER'
             AND amount_vnd = ?
             AND occurred_at >= ?
             AND occurred_at <= ?
           LIMIT 1`
        )
        .get(input.userId, resolved.accountId, roundedAmt, twoHrMin, twoHrMax) as
        | Record<string, unknown>
        | undefined;
      if (existingTransferOnCard) {
        mirrorRef.tx = existingTransferOnCard;
        return;
      }
    }

    // 3b. Anti-Double Counting: Check for matching opposite-direction internal transfer leg within ±15 minutes (or ±2 hours for card repayments)!
    if (input.direction === 'EXPENSE' || input.direction === 'INCOME') {
      const oppositeType = input.direction === 'EXPENSE' ? 'INCOME' : 'EXPENSE';
      const windowMs =
        (isCardRepaymentCue ? 120 : TRANSFER_PAIR_WINDOW_MINUTES) * 60 * 1000;
      const minIso = new Date(txMs - windowMs).toISOString();
      const maxIso = new Date(txMs + windowMs).toISOString();

      const candidate = db
        .prepare(
          `SELECT t.id, t.account_id, t.workspace_id, t.amount_vnd, a.name as account_name, a.kind as account_kind
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           WHERE t.user_id = ?
             AND t.account_id != ?
             AND t.type = ?
             AND t.amount_vnd = ?
             AND t.transfer_pair_id IS NULL
             AND t.is_reimbursable = 0
             AND t.review_status != 'IGNORED'
             AND t.occurred_at >= ?
             AND t.occurred_at <= ?
             AND NOT EXISTS (
               SELECT 1 FROM reimbursement_links rl
               WHERE rl.expense_tx_id = t.id OR rl.refund_tx_id = t.id
             )
           ORDER BY ABS(strftime('%s', t.occurred_at) - strftime('%s', ?)) ASC
           LIMIT 1`
        )
        .get(
          input.userId,
          resolved.accountId,
          oppositeType,
          roundedAmt,
          minIso,
          maxIso,
          occurredAt
        ) as
        | {
            id: string;
            account_id: string;
            workspace_id: string;
            amount_vnd: number;
            account_name: string;
            account_kind: string;
          }
        | undefined;

      if (candidate) {
        const isBankToCreditPair =
          (resolvedAccMeta?.kind !== 'CREDIT' &&
            input.direction === 'EXPENSE' &&
            candidate.account_kind === 'CREDIT') ||
          (resolvedAccMeta?.kind === 'CREDIT' &&
            input.direction === 'INCOME' &&
            candidate.account_kind !== 'CREDIT');

        transferPairId = generateId(isBankToCreditPair ? 'ccpay' : 'pair');
        pairedWithId = candidate.id;
        confidence = 0.99;
        reviewStatus = 'CONFIRMED';

        if (isBankToCreditPair) {
          // User preference: paying a credit card statement from main account is recorded as EXPENSE on main account,
          // while the credit card leg stays TRANSFER (limit restore, 0đ income).
          if (resolvedAccMeta?.kind === 'CREDIT') {
            finalType = 'TRANSFER';
            netAmountVnd = 0;
            categoryId = null;
            const bankRepayCatId = ensureCreditRepayCategory(
              db,
              input.userId,
              candidate.workspace_id
            );
            db.prepare(
              `UPDATE transactions
               SET type = 'EXPENSE',
                   net_amount_vnd = amount_vnd,
                   category_id = ?,
                   transfer_pair_id = ?,
                   confidence = 0.99,
                   review_status = 'CONFIRMED'
               WHERE id = ? AND user_id = ?`
            ).run(bankRepayCatId, transferPairId, candidate.id, input.userId);
          } else {
            finalType = 'EXPENSE';
            netAmountVnd = roundedAmt;
            categoryId = ensureCreditRepayCategory(db, input.userId, resolved.workspaceId);
            db.prepare(
              `UPDATE transactions
               SET type = 'TRANSFER',
                   net_amount_vnd = 0,
                   category_id = NULL,
                   transfer_pair_id = ?,
                   confidence = 0.99,
                   review_status = 'CONFIRMED'
               WHERE id = ? AND user_id = ?`
            ).run(transferPairId, candidate.id, input.userId);
          }
        } else {
          finalType = 'TRANSFER';
          netAmountVnd = 0;
          categoryId = null;

          // Upgrade the earlier opposite leg into TRANSFER as well -> zero double counting!
          db.prepare(
            `UPDATE transactions
             SET type = 'TRANSFER',
                 net_amount_vnd = 0,
                 category_id = NULL,
                 transfer_pair_id = ?,
                 confidence = 0.99,
                 review_status = 'CONFIRMED'
             WHERE id = ? AND user_id = ?`
          ).run(transferPairId, candidate.id, input.userId);
        }
      }
    }

    // 3c. Single-sided Bank -> Credit Card top-up / statement payment:
    // Records EXPENSE on Bank account (-X, category: Trả nợ thẻ tín dụng) AND restores Credit Card limit (+X) as a mirror TRANSFER (0đ income!)
    let autoCreatedCreditLeg: { id: string; workspace_id: string; name: string } | null = null;
    if (
      !transferPairId &&
      isCardRepaymentCue &&
      input.direction === 'EXPENSE' &&
      resolvedAccMeta &&
      resolvedAccMeta.kind !== 'CREDIT'
    ) {
      const targetCredit = db
        .prepare(
          `SELECT id, workspace_id, name FROM accounts
           WHERE user_id = ? AND kind = 'CREDIT'
           ORDER BY CASE WHEN workspace_id = ? THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`
        )
        .get(input.userId, resolved.workspaceId) as
        | { id: string; workspace_id: string; name: string }
        | undefined;

      if (targetCredit) {
        const twoHrMin = new Date(txMs - 2 * 60 * 60 * 1000).toISOString();
        const twoHrMax = new Date(txMs + 2 * 60 * 60 * 1000).toISOString();
        const existingCreditLeg = db
          .prepare(
            `SELECT id, transfer_pair_id FROM transactions
             WHERE user_id = ?
               AND account_id = ?
               AND type = 'TRANSFER'
               AND amount_vnd = ?
               AND occurred_at >= ?
               AND occurred_at <= ?
             LIMIT 1`
          )
          .get(input.userId, targetCredit.id, roundedAmt, twoHrMin, twoHrMax) as
          | { id: string; transfer_pair_id: string | null }
          | undefined;

        transferPairId = existingCreditLeg?.transfer_pair_id || generateId('ccpay');
        finalType = 'EXPENSE';
        netAmountVnd = roundedAmt;
        categoryId = ensureCreditRepayCategory(db, input.userId, resolved.workspaceId);
        confidence = 0.99;
        reviewStatus = 'CONFIRMED';
        finalNote = `Thanh toán sao kê thẻ ${targetCredit.name}${input.note ? `: ${input.note}` : ''}`.slice(0, 160);

        if (existingCreditLeg) {
          pairedWithId = existingCreditLeg.id;
          if (!existingCreditLeg.transfer_pair_id) {
            db.prepare('UPDATE transactions SET transfer_pair_id = ? WHERE id = ? AND user_id = ?').run(
              transferPairId,
              existingCreditLeg.id,
              input.userId
            );
          }
        } else {
          autoCreatedCreditLeg = targetCredit;
        }
      }
    } else if (
      !transferPairId &&
      input.direction === 'INCOME' &&
      resolvedAccMeta?.kind === 'CREDIT' &&
      !/\b(?:refund|hoàn\s*tiền|hoan\s*tien|cashback|hoàn\s*trả\s*đơn)\b/i.test(
        `${input.note ?? ''} ${input.rawSourceText ?? ''}`
      )
    ) {
      // Any non-refund Credit Card inflow (+X) restores card limit without inflating monthly/daily Income!
      finalType = 'TRANSFER';
      netAmountVnd = 0;
      categoryId = null;
      confidence = 0.99;
      reviewStatus = 'CONFIRMED';
      if (!/^(?:Cộng hạn mức|Hoàn hạn mức)/i.test(finalNote)) {
        finalNote = `Hoàn hạn mức thẻ: ${finalNote}`.slice(0, 160);
      }
    }

    // 4. Insert the transaction
    db.prepare(
      `INSERT INTO transactions (
        id, user_id, workspace_id, account_id, category_id, type,
        amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
        raw_source_text, source, confidence, review_status, transfer_pair_id,
        is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      txId,
      input.userId,
      resolved.workspaceId,
      resolved.accountId,
      categoryId,
      finalType,
      roundedAmt,
      netAmountVnd,
      input.counterparty ?? null,
      input.counterpartyAccount ?? null,
      finalNote,
      input.rawSourceText ?? null,
      input.source,
      confidence,
      reviewStatus,
      transferPairId,
      input.isReimbursable ? 1 : 0,
      input.expectedSelfShareVnd ?? null,
      occurredAt,
      input.dedupHash ?? null,
      nowIso
    );

    // 5. Update Account Balance accurately & save historical balance_after_vnd snapshot
    if (input.skipBalanceUpdate) {
      if (typeof input.balanceAfterVnd === 'number' && input.balanceAfterVnd >= 0) {
        db.prepare('UPDATE transactions SET balance_after_vnd = ? WHERE id = ? AND user_id = ?').run(
          Math.round(input.balanceAfterVnd),
          txId,
          input.userId
        );
      }
    } else {
      let balanceAfterSnapshot: number | null = null;
      if (typeof input.balanceAfterVnd === 'number' && input.balanceAfterVnd >= 0) {
        balanceAfterSnapshot = Math.round(input.balanceAfterVnd);
        db.prepare('UPDATE accounts SET balance_vnd = ? WHERE id = ? AND user_id = ?').run(
          balanceAfterSnapshot,
          resolved.accountId,
          input.userId
        );
      } else if (input.direction !== 'TRANSFER') {
        const delta = input.direction === 'INCOME' ? roundedAmt : -roundedAmt;
        db.prepare(
          'UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ? AND user_id = ?'
        ).run(delta, resolved.accountId, input.userId);
        const updatedAcc = db
          .prepare('SELECT balance_vnd FROM accounts WHERE id = ? AND user_id = ?')
          .get(resolved.accountId, input.userId) as { balance_vnd: number } | undefined;
        if (updatedAcc) {
          balanceAfterSnapshot = updatedAcc.balance_vnd;
        }
      } else {
        const currentAcc = db
          .prepare('SELECT balance_vnd FROM accounts WHERE id = ? AND user_id = ?')
          .get(resolved.accountId, input.userId) as { balance_vnd: number } | undefined;
        if (currentAcc) {
          balanceAfterSnapshot = currentAcc.balance_vnd;
        }
      }

      if (balanceAfterSnapshot !== null) {
        db.prepare('UPDATE transactions SET balance_after_vnd = ? WHERE id = ? AND user_id = ?').run(
          balanceAfterSnapshot,
          txId,
          input.userId
        );
      }
    }

    // 5b. If auto-paired Bank -> Credit Card repayment, also credit (+X) the Credit Card limit & insert its mirror TRANSFER leg!
    if (autoCreatedCreditLeg && transferPairId) {
      let ccBalanceAfter: number | null = null;
      if (!input.skipBalanceUpdate) {
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ? AND user_id = ?').run(
          roundedAmt,
          autoCreatedCreditLeg.id,
          input.userId
        );
        const updatedCc = db
          .prepare('SELECT balance_vnd FROM accounts WHERE id = ?')
          .get(autoCreatedCreditLeg.id) as { balance_vnd: number } | undefined;
        if (updatedCc) ccBalanceAfter = updatedCc.balance_vnd;
      }
      const mirrorId = generateId('tx');
      pairedWithId = mirrorId;
      db.prepare(
        `INSERT INTO transactions (
          id, user_id, workspace_id, account_id, category_id, type,
          amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
          raw_source_text, source, confidence, review_status, transfer_pair_id,
          is_reimbursable, expected_self_share_vnd, balance_after_vnd, occurred_at, dedup_hash, created_at
        ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, ?, NULL, ?, NULL, ?, 0.99, 'CONFIRMED', ?, 0, NULL, ?, ?, NULL, ?)`
      ).run(
        mirrorId,
        input.userId,
        autoCreatedCreditLeg.workspace_id,
        autoCreatedCreditLeg.id,
        roundedAmt,
        resolvedAccMeta?.name ?? 'Ngân hàng',
        `Cộng hạn mức thẻ từ ${resolvedAccMeta?.name ?? 'Ngân hàng'}`,
        input.source,
        transferPairId,
        ccBalanceAfter,
        occurredAt,
        nowIso
      );
    }
  });

  runAtomic();

  if (mirrorRef.tx) {
    return {
      duplicate: true,
      pairedAsTransfer: true,
      pairedWithTransactionId: String(mirrorRef.tx.id),
      suggestedReimbursableExpenseId: null,
      transaction: mirrorRef.tx,
    };
  }

  // 6. Check if an incoming payment looks like a friend's reimbursement for a recent open group expense
  let suggestedReimbursableExpenseId: string | null = null;
  if (finalType === 'INCOME') {
    const openExpense = db
      .prepare(
        `SELECT id FROM transactions
         WHERE user_id = ?
           AND workspace_id = ?
           AND type = 'EXPENSE'
           AND is_reimbursable = 1
           AND net_amount_vnd > 0
           AND review_status != 'IGNORED'
         ORDER BY occurred_at DESC
         LIMIT 1`
      )
      .get(input.userId, resolved.workspaceId) as { id: string } | undefined;

    if (openExpense) {
      suggestedReimbursableExpenseId = openExpense.id;
    }
  }

  const created = db
    .prepare(
      `SELECT t.*, a.name as account_name, a.kind as account_kind,
              c.name as category_name, c.slug as category_slug, c.color as category_color
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.id = ?`
    )
    .get(txId) as Record<string, unknown>;

  return {
    duplicate: false,
    pairedAsTransfer: Boolean(transferPairId),
    pairedWithTransactionId: pairedWithId,
    suggestedReimbursableExpenseId,
    transaction: created,
  };
}

export function recalculateReimbursementNetAmounts(
  db: DbInstance,
  userId: string,
  expenseTxId: string,
  refundTxId: string
): void {
  const expense = db
    .prepare('SELECT id, amount_vnd FROM transactions WHERE id = ? AND user_id = ?')
    .get(expenseTxId, userId) as { id: string; amount_vnd: number } | undefined;

  if (expense) {
    const sumExp = db
      .prepare(
        'SELECT COALESCE(SUM(allocated_vnd), 0) as total FROM reimbursement_links WHERE expense_tx_id = ? AND user_id = ?'
      )
      .get(expenseTxId, userId) as { total: number };
    const newNet = Math.max(0, expense.amount_vnd - sumExp.total);
    db.prepare(
      'UPDATE transactions SET net_amount_vnd = ?, is_reimbursable = 1 WHERE id = ? AND user_id = ?'
    ).run(newNet, expenseTxId, userId);
  }

  const refund = db
    .prepare('SELECT id, amount_vnd FROM transactions WHERE id = ? AND user_id = ?')
    .get(refundTxId, userId) as { id: string; amount_vnd: number } | undefined;

  if (refund) {
    const sumRef = db
      .prepare(
        'SELECT COALESCE(SUM(allocated_vnd), 0) as total FROM reimbursement_links WHERE refund_tx_id = ? AND user_id = ?'
      )
      .get(refundTxId, userId) as { total: number };
    const newRefundNet = Math.max(0, refund.amount_vnd - sumRef.total);
    db.prepare(
      "UPDATE transactions SET net_amount_vnd = ?, review_status = 'CONFIRMED' WHERE id = ? AND user_id = ?"
    ).run(newRefundNet, refundTxId, userId);
  }
}

export function linkReimbursement(
  db: DbInstance,
  params: {
    userId: string;
    expenseTxId: string;
    refundTxId: string;
    allocatedVnd?: number;
  }
): { linkId: string; allocatedVnd: number; expenseNetVnd: number; refundNetVnd: number } {
  const expense = db
    .prepare(
      "SELECT id, amount_vnd, net_amount_vnd, type FROM transactions WHERE id = ? AND user_id = ?"
    )
    .get(params.expenseTxId, params.userId) as
    | { id: string; amount_vnd: number; net_amount_vnd: number; type: string }
    | undefined;

  const refund = db
    .prepare(
      "SELECT id, amount_vnd, net_amount_vnd, type FROM transactions WHERE id = ? AND user_id = ?"
    )
    .get(params.refundTxId, params.userId) as
    | { id: string; amount_vnd: number; net_amount_vnd: number; type: string }
    | undefined;

  if (!expense || expense.type !== 'EXPENSE') {
    throw new Error('Khoản chi gốc không tồn tại hoặc không phải giao dịch Chi.');
  }
  if (!refund || refund.type !== 'INCOME') {
    throw new Error('Khoản hoàn tiền không tồn tại hoặc không phải giao dịch Thu.');
  }

  const maxAllocatable = Math.min(expense.net_amount_vnd, refund.net_amount_vnd);
  const allocated = params.allocatedVnd
    ? Math.min(Math.round(params.allocatedVnd), expense.amount_vnd, refund.amount_vnd)
    : maxAllocatable > 0
      ? maxAllocatable
      : Math.min(expense.amount_vnd, refund.amount_vnd);

  if (allocated <= 0) {
    throw new Error('Số tiền khấu trừ chi hộ phải lớn hơn 0đ.');
  }

  const linkId = generateId('rl');
  const runLink = db.transaction(() => {
    db.prepare(
      `INSERT INTO reimbursement_links (id, user_id, expense_tx_id, refund_tx_id, allocated_vnd, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(expense_tx_id, refund_tx_id) DO UPDATE SET allocated_vnd = excluded.allocated_vnd`
    ).run(linkId, params.userId, expense.id, refund.id, allocated, new Date().toISOString());

    recalculateReimbursementNetAmounts(db, params.userId, expense.id, refund.id);
  });

  runLink();

  const updatedExpense = db
    .prepare('SELECT net_amount_vnd FROM transactions WHERE id = ?')
    .get(expense.id) as { net_amount_vnd: number };
  const updatedRefund = db
    .prepare('SELECT net_amount_vnd FROM transactions WHERE id = ?')
    .get(refund.id) as { net_amount_vnd: number };

  return {
    linkId,
    allocatedVnd: allocated,
    expenseNetVnd: updatedExpense.net_amount_vnd,
    refundNetVnd: updatedRefund.net_amount_vnd,
  };
}

export function unlinkReimbursement(
  db: DbInstance,
  userId: string,
  linkId: string
): void {
  const link = db
    .prepare(
      'SELECT id, expense_tx_id, refund_tx_id FROM reimbursement_links WHERE id = ? AND user_id = ?'
    )
    .get(linkId, userId) as
    | { id: string; expense_tx_id: string; refund_tx_id: string }
    | undefined;

  if (!link) {
    throw new Error('Không tìm thấy liên kết hoàn tiền.');
  }

  const runUnlink = db.transaction(() => {
    db.prepare('DELETE FROM reimbursement_links WHERE id = ? AND user_id = ?').run(linkId, userId);
    recalculateReimbursementNetAmounts(db, userId, link.expense_tx_id, link.refund_tx_id);
  });

  runUnlink();
}

export function markTransactionAsInternalTransfer(
  db: DbInstance,
  userId: string,
  txId: string,
  counterAccountId?: string
): void {
  const tx = db
    .prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ?')
    .get(txId, userId) as
    | {
        id: string;
        workspace_id: string;
        account_id: string;
        type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
        amount_vnd: number;
        occurred_at: string;
      }
    | undefined;

  if (!tx) {
    throw new Error('Không tìm thấy giao dịch.');
  }

  const pairId = generateId('pair');
  const runConvert = db.transaction(() => {
    db.prepare(
      `UPDATE transactions
       SET type = 'TRANSFER',
           net_amount_vnd = 0,
           category_id = NULL,
           transfer_pair_id = COALESCE(transfer_pair_id, ?),
           review_status = 'CONFIRMED',
           confidence = 1.0
       WHERE id = ? AND user_id = ?`
    ).run(pairId, txId, userId);

    // Optional: create mirror leg on destination wallet if specified by user
    if (counterAccountId && counterAccountId !== tx.account_id && tx.type !== 'TRANSFER') {
      const counterAcc = db
        .prepare('SELECT id, workspace_id, name FROM accounts WHERE id = ? AND user_id = ?')
        .get(counterAccountId, userId) as
        | { id: string; workspace_id: string; name: string }
        | undefined;
      if (counterAcc) {
        const delta = tx.type === 'EXPENSE' ? tx.amount_vnd : -tx.amount_vnd;
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
          delta,
          counterAcc.id
        );
        db.prepare(
          `INSERT INTO transactions (
            id, user_id, workspace_id, account_id, category_id, type,
            amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
            raw_source_text, source, confidence, review_status, transfer_pair_id,
            is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, NULL, NULL, ?, NULL, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, NULL, ?, NULL, ?)`
        ).run(
          generateId('tx'),
          userId,
          counterAcc.workspace_id,
          counterAcc.id,
          tx.amount_vnd,
          `Đối ứng chuyển ví nội bộ`,
          pairId,
          tx.occurred_at,
          new Date().toISOString()
        );
      }
    }
  });

  runConvert();
}
