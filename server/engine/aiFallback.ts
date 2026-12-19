export interface AiParsedTransaction {
  amountVnd: number;
  direction: 'EXPENSE' | 'INCOME';
  categorySlug: string | null;
  walletHint: string | null;
  note: string;
  isReimbursable: boolean;
}

export async function parseWithGeminiFallback(
  rawText: string,
  geminiApiKey: string
): Promise<AiParsedTransaction | null> {
  if (!geminiApiKey || !rawText.trim()) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const prompt = `Bạn là bộ phân tích giao dịch tài chính cá nhân Việt Nam. Hãy trích xuất JSON từ câu sau:
"${rawText}"

Trả về đúng 1 JSON object (không markdown) theo cấu trúc:
{
  "amountVnd": <số nguyên VND dương, ví dụ 45000>,
  "direction": "EXPENSE" | "INCOME",
  "categorySlug": "food" | "coffee" | "transport" | "housing" | "groceries" | "shopping" | "health" | "subscriptions" | "social" | "petty_cash" | "salary" | "side_income" | null,
  "walletHint": "cash" | "momo" | "zalopay" | "shopeepay" | "vcb" | "tcb" | "mbbank" | "acb" | "bidv" | null,
  "note": "<mô tả ngắn gọn tiếng Việt>",
  "isReimbursable": true | false
}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
      geminiApiKey
    )}`;

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const jsonText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) return null;

    const parsed = JSON.parse(jsonText) as Partial<AiParsedTransaction>;
    if (!parsed.amountVnd || typeof parsed.amountVnd !== 'number' || parsed.amountVnd <= 0) {
      return null;
    }

    return {
      amountVnd: Math.round(parsed.amountVnd),
      direction: parsed.direction === 'INCOME' ? 'INCOME' : 'EXPENSE',
      categorySlug: parsed.categorySlug ?? null,
      walletHint: parsed.walletHint ?? null,
      note: (parsed.note ?? rawText).trim(),
      isReimbursable: Boolean(parsed.isReimbursable),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
