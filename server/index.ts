import { createApp } from './app.ts';
import {
  flushCloudBackupNow,
  restoreFromCloudIfNeeded,
  shutdownCloudPersistence,
} from './db/cloudPersistence.ts';
import { startTelegramBotLoop } from './services/telegramBot.ts';

async function bootstrap() {
  await restoreFromCloudIfNeeded();

  const port = Number.parseInt(process.env.PORT ?? '3001', 10);
  const app = createApp();

  // Ensure initial schema is persisted once if cloud DB started empty
  void flushCloudBackupNow();

  const server = app.listen(port, () => {
    console.log(`[Sổ Thu Chi API & PWA] Đang chạy tại cổng ${port}`);
    startTelegramBotLoop();
  });

  const gracefulExit = async (signal: string) => {
    console.log(`[Sổ Thu Chi] Nhận tín hiệu ${signal}, đang đồng bộ dữ liệu trước khi tắt...`);
    server.close();
    await shutdownCloudPersistence();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void gracefulExit('SIGTERM');
  });
  process.on('SIGINT', () => {
    void gracefulExit('SIGINT');
  });
}

void bootstrap();
