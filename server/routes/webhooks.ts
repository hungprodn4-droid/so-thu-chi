import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { ingestAndCleanTransaction } from '../engine/antiDoubleCount.ts';
import {
  getActiveParserConfig,
  parseBankNotification,
  resetParserConfigToDiskDefault,
  syncParserConfigFromRemoteUrl,
  updateActiveParserConfig,
} from '../engine/bankParser.ts';
import type { BankParserConfigFile } from '../engine/bankParser.ts';
import { computeSafeToSpendDashboard } from '../engine/proactiveControl.ts';
import { parseVietnameseExpenseText } from '../engine/vietnameseNlp.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';

export const webhooksRouter = Router();

function extractWebhookKeyFromRequest(req: {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  body: unknown;
}): string | null {
  const headerKey = req.headers['x-webhook-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer whk_')) {
    return authHeader.slice(7).trim();
  }

  if (typeof req.query.key === 'string' && req.query.key.trim()) {
    return req.query.key.trim();
  }

  if (req.body && typeof req.body === 'object' && 'key' in req.body) {
    const bodyKey = (req.body as { key?: unknown }).key;
    if (typeof bodyKey === 'string' && bodyKey.trim()) return bodyKey.trim();
  }

  return null;
}

// Public Webhook endpoint authenticated by personal whk_... token (for iOS Apple Shortcuts & Android MacroDroid)
webhooksRouter.post('/ingest', (req, res) => {
  const webhookKey = extractWebhookKeyFromRequest({
    headers: req.headers,
    query: req.query as Record<string, unknown>,
    body: req.body,
  });

  if (!webhookKey) {
    res.status(401).json({ error: 'Thiếu khóa X-Webhook-Key (whk_...).' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare('SELECT id, display_name FROM users WHERE webhook_key = ?')
    .get(webhookKey) as { id: string; display_name: string } | undefined;

  if (!user) {
    res.status(403).json({ error: 'Khóa Webhook không hợp lệ hoặc đã bị thu hồi.' });
    return;
  }

  const body =
    typeof req.body === 'string'
      ? { text: req.body }
      : ((req.body ?? {}) as {
          text?: string;
          bigText?: string;
          content?: string;
          body?: string;
          message?: string;
          textPreview?: string;
          title?: string;
          sender?: string;
          app?: string;
          appName?: string;
          package?: string;
          packageName?: string;
          receivedAt?: string | number;
          timestamp?: string | number;
          workspaceId?: string;
        });

  const pickNonEmpty = (...vals: Array<string | undefined>): string => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim().length > 0) return v.trim();
    }
    return '';
  };

  const rawText = pickNonEmpty(
    body.bigText,
    body.text,
    body.content,
    body.body,
    body.message,
    body.textPreview
  );
  if (!rawText) {
    res.status(400).json({ error: 'Nội dung thông báo (text) trống.' });
    return;
  }

  const normalizeTimestamp = (val?: string | number): string | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val === 'number' && Number.isFinite(val)) {
      const ms = val < 1e12 ? val * 1000 : val;
      return new Date(ms).toISOString();
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d{10,13}$/.test(trimmed)) {
        const num = Number(trimmed);
        return new Date(num < 1e12 ? num * 1000 : num).toISOString();
      }
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    }
    return undefined;
  };

  const normalizedReceivedAt = normalizeTimestamp(body.receivedAt ?? body.timestamp);
  const resolvedPackage = body.packageName ?? body.package ?? body.app;
  const resolvedSender = body.sender ?? body.appName ?? body.app;

  try {
    const bankParsed = parseBankNotification({
      text: rawText,
      title: body.title,
      sender: resolvedSender,
      packageName: resolvedPackage,
      receivedAt: normalizedReceivedAt,
      userId: user.id,
    });

    let ingestRes;
    let engineUsed = 'BANK_PARSER';

    if (bankParsed) {
      engineUsed = `BANK_PARSER:${bankParsed.institutionId}`;
      ingestRes = ingestAndCleanTransaction(db, {
        userId: user.id,
        workspaceId: body.workspaceId,
        institutionId: bankParsed.institutionId,
        accountHint: bankParsed.accountHint,
        direction: bankParsed.direction,
        amountVnd: bankParsed.amountVnd,
        balanceAfterVnd: bankParsed.balanceAfterVnd,
        counterparty: bankParsed.counterparty,
        counterpartyAccount: bankParsed.counterpartyAccount,
        note: bankParsed.note,
        rawSourceText: rawText,
        source: 'WEBHOOK',
        occurredAt: normalizedReceivedAt,
        dedupHash: bankParsed.dedupHash,
      });
    } else {
      const nlpParsed = parseVietnameseExpenseText(rawText);
      if (!nlpParsed) {
        res.status(202).json({
          ignored: true,
          reason: 'Thông báo không chứa biến động số tiền (VD: tin nhắn quảng cáo/OTP).',
        });
        return;
      }
      engineUsed = 'VIETNAMESE_NLP';
      ingestRes = ingestAndCleanTransaction(db, {
        userId: user.id,
        workspaceId: body.workspaceId,
        institutionId: nlpParsed.institutionId,
        direction: nlpParsed.direction,
        amountVnd: nlpParsed.amountVnd,
        note: nlpParsed.note,
        rawSourceText: rawText,
        source: 'WEBHOOK',
        occurredAt: normalizedReceivedAt,
        isReimbursable: nlpParsed.isReimbursable,
        isTransferHint: nlpParsed.isTransferHint,
        isRefundHint: nlpParsed.isRefundHint,
      });
    }

    const dash = computeSafeToSpendDashboard(db, { userId: user.id });

    res.status(ingestRes.duplicate ? 200 : 201).json({
      ok: true,
      engineUsed,
      ...ingestRes,
      remainingTodayVnd: dash.remainingTodayVnd,
      shortReply: ingestRes.duplicate
        ? 'Đã bỏ qua thông báo trùng lặp.'
        : ingestRes.pairedAsTransfer
          ? `Tự động khớp Chuyển ví nội bộ ${Number(ingestRes.transaction.amount_vnd).toLocaleString('vi-VN')}đ (Không tính chi tiêu).`
          : `Đã ghi ${Number(ingestRes.transaction.amount_vnd).toLocaleString('vi-VN')}đ • Tổng chi tháng này: ${dash.spentMonthNetVnd.toLocaleString('vi-VN')}đ`,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Lỗi xử lý Webhook.',
    });
  }
});

// Ready-to-import Android MacroDroid configuration generator for the logged-in friend
webhooksRouter.get('/macrodroid-template', requireAuth, (req: AuthedRequest, res) => {
  const config = getActiveParserConfig();
  const origin =
    (typeof req.query.origin === 'string' && req.query.origin.trim()) ||
    `${req.protocol}://${req.get('host')}`;

  const allPackages = Array.from(
    new Set(config.institutions.flatMap((inst) => inst.packageNames))
  );

  const template = {
    macroName: 'Sổ Thu Chi - Tự động đọc biến động số dư Ngân hàng & Ví',
    description:
      'Đẩy ngầm thông báo biến động số dư từ Ngân hàng & Ví điện tử Việt Nam về Sổ Thu Chi cá nhân của bạn (Bỏ qua OTP).',
    trigger: {
      type: 'NotificationReceived',
      monitoredPackages: allPackages,
      excludeRegex: '(?:OTP|Mã xác thực|Ma xac thuc|khuyến mãi|ưu đãi)',
    },
    action: {
      type: 'HttpRequest',
      method: 'POST',
      url: `${origin}/api/webhooks/ingest`,
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Key': req.user!.webhook_key,
      },
      jsonBodyTemplate: {
        package: '{not_app_package}',
        title: '{not_title}',
        text: '{not_text}',
      },
    },
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="so-thu-chi-macrodroid-webhook.json"'
  );
  res.send(JSON.stringify(template, null, 2));
});

// Remote Bank Parser Configuration inspection, dry-run tester & hot-reload endpoints
webhooksRouter.get('/parsers', requireAuth, (_req, res) => {
  res.json({ config: getActiveParserConfig() });
});

webhooksRouter.post('/parsers/test', requireAuth, (req: AuthedRequest, res) => {
  const { text, title, packageName } = req.body as {
    text?: string;
    title?: string;
    packageName?: string;
  };
  const parsed = parseBankNotification({
    text: text ?? '',
    title,
    packageName,
    userId: req.user!.id,
  });
  const nlpFallback = !parsed ? parseVietnameseExpenseText(text ?? '') : null;

  res.json({
    matchedBankParser: Boolean(parsed),
    bankResult: parsed,
    nlpFallback,
  });
});

webhooksRouter.put('/parsers', requireAuth, (req: AuthedRequest, res) => {
  if (!req.user!.is_owner) {
    res.status(403).json({
      error: 'Chỉ quản trị viên (Owner) mới được phép cập nhật cấu hình Remote Parser chung.',
    });
    return;
  }

  try {
    const updated = updateActiveParserConfig(req.body as BankParserConfigFile);
    res.json({ ok: true, config: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Cấu hình JSON không hợp lệ.',
    });
  }
});

webhooksRouter.post('/parsers/sync-url', requireAuth, async (req: AuthedRequest, res) => {
  if (!req.user!.is_owner) {
    res.status(403).json({ error: 'Chỉ quản trị viên mới được đồng bộ Remote Config URL.' });
    return;
  }
  const { url } = req.body as { url?: string };
  if (!url?.trim()) {
    res.status(400).json({ error: 'Vui lòng cung cấp URL JSON cấu hình.' });
    return;
  }
  try {
    const updated = await syncParserConfigFromRemoteUrl(url.trim());
    res.json({ ok: true, config: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể đồng bộ từ URL.',
    });
  }
});

webhooksRouter.post('/parsers/reset', requireAuth, (req: AuthedRequest, res) => {
  if (!req.user!.is_owner) {
    res.status(403).json({ error: 'Chỉ quản trị viên mới được khôi phục cấu hình mặc định.' });
    return;
  }
  const config = resetParserConfigToDiskDefault();
  res.json({ ok: true, config });
});

// 1-Tap Live Bank Notification Scenarios Simulator inside the App
webhooksRouter.post('/simulate', requireAuth, (req: AuthedRequest, res) => {
  const { scenario } = req.body as {
    scenario:
      | 'vcb_coffee'
      | 'internal_transfer_pair'
      | 'ambiguous_p2p'
      | 'friend_reimburse'
      | 'biz_invoice';
  };

  const db = getDb();
  const userId = req.user!.id;
  const now = new Date();

  try {
    if (scenario === 'internal_transfer_pair') {
      const t1 = now.toISOString();
      const t2 = new Date(now.getTime() + 45 * 1000).toISOString();
      const leg1Text = `Tài khoản 19036123456011 vừa giảm 300,000 VND. Nội dung: NAP VI MOMO ${now.getTime()}`;
      const leg2Text = `Ví MoMo: +300.000đ từ nguồn tiền Techcombank (${now.getTime()}).`;

      const p1 = parseBankNotification({
        text: leg1Text,
        packageName: 'vn.com.techcombank.bb.app',
        receivedAt: t1,
        userId,
      })!;
      const r1 = ingestAndCleanTransaction(db, {
        userId,
        institutionId: p1.institutionId,
        accountHint: p1.accountHint,
        direction: p1.direction,
        amountVnd: p1.amountVnd,
        note: p1.note,
        rawSourceText: leg1Text,
        source: 'WEBHOOK',
        occurredAt: t1,
      });

      const p2 = parseBankNotification({
        text: leg2Text,
        packageName: 'com.mservice.momotransfer',
        receivedAt: t2,
        userId,
      })!;
      const r2 = ingestAndCleanTransaction(db, {
        userId,
        institutionId: p2.institutionId,
        accountHint: p2.accountHint,
        direction: p2.direction,
        amountVnd: p2.amountVnd,
        note: p2.note,
        rawSourceText: leg2Text,
        source: 'WEBHOOK',
        occurredAt: t2,
      });

      res.status(201).json({
        ok: true,
        scenario,
        message:
          'Đã bắn 2 thông báo (Techcombank -300.000đ & MoMo +300.000đ cách nhau 45 giây) -> Hệ thống tự động khớp cặp Chuyển ví nội bộ (Chi tiêu = 0đ)!',
        results: [r1, r2],
      });
      return;
    }

    const sampleMessages: Record<
      string,
      { pkg: string; text: string; desc: string }
    > = {
      vcb_coffee: {
        pkg: 'com.VCB',
        text: `SD TK 0071004567 -59,000VND luc 09:30. Ref MBVCB.${Date.now()}.HIGHLANDS COFFEE NGUYEN HUE`,
        desc: 'Thông báo VCB mua Highlands Coffee 59.000đ -> Tự động nhận diện & duyệt thẳng vào Cà phê!',
      },
      ambiguous_p2p: {
        pkg: 'com.VCB',
        text: `SD TK 0071004567 -125,000VND luc 12:20. Ref IBFT TRAN QUOC BAO chuyen khoan ${Date.now()}`,
        desc: 'Chuyển khoản cá nhân không ghi rõ mục đích -> Đẩy vào hàng đợi Chốt sổ 60s cuối ngày (Swipe Review)!',
      },
      friend_reimburse: {
        pkg: 'com.mservice.momotransfer',
        text: `Bạn vừa nhận 250.000đ từ Nguyễn Minh Khôi trên MoMo. Lời nhắn: trả tiền ăn nhóm hôm qua ${Date.now()}.`,
        desc: 'Bạn bè chuyển trả 250.000đ qua MoMo -> Đẩy vào Chốt sổ 60s kèm gợi ý gắn Hoàn tiền Chi hộ!',
      },
      biz_invoice: {
        pkg: 'com.mbmobile',
        text: `TK 0987654321|GD: -4,200,000VND|SD: 23,800,000VND|ND: THANH TOAN QUANG CAO DU AN ${Date.now()}`,
        desc: 'Thông báo MB Bank tài khoản Dự án (-4.200.000đ) -> Tự động đi vào Workspace Làm ăn, Safe-to-Spend cá nhân không đổi!',
      },
    };

    const chosen = sampleMessages[scenario] ?? sampleMessages.vcb_coffee!;
    const parsed = parseBankNotification({
      text: chosen.text,
      packageName: chosen.pkg,
      receivedAt: now.toISOString(),
      userId,
    })!;

    const result = ingestAndCleanTransaction(db, {
      userId,
      institutionId: parsed.institutionId,
      accountHint: parsed.accountHint,
      direction: parsed.direction,
      amountVnd: parsed.amountVnd,
      balanceAfterVnd: parsed.balanceAfterVnd,
      counterparty: parsed.counterparty,
      counterpartyAccount: parsed.counterpartyAccount,
      note: parsed.note,
      rawSourceText: chosen.text,
      source: 'WEBHOOK',
      occurredAt: now.toISOString(),
      dedupHash: parsed.dedupHash,
    });

    res.status(201).json({
      ok: true,
      scenario,
      message: chosen.desc,
      results: [result],
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Lỗi chạy giả lập thông báo.',
    });
  }
});
