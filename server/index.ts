import { createApp } from './app.ts';
import { startTelegramBotLoop } from './services/telegramBot.ts';

const port = Number.parseInt(process.env.PORT ?? '3001', 10);
const app = createApp();

app.listen(port, () => {
  console.log(`[Sổ Chặt API & PWA] Đang chạy tại cổng ${port}`);
  startTelegramBotLoop();
});
