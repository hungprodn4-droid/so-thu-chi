import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const BUILD_ID =
  process.env.RENDER_GIT_COMMIT?.slice(0, 7) ||
  new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12);

function buildVersionManifestPlugin(): Plugin {
  return {
    name: 'so-thu-chi-version-manifest',
    writeBundle(options) {
      const outDir = options.dir || path.resolve(process.cwd(), 'dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify(
          {
            buildId: BUILD_ID,
            builtAt: new Date().toISOString(),
          },
          null,
          2
        )
      );
      const swPath = path.join(outDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swRaw = fs.readFileSync(swPath, 'utf8');
        fs.writeFileSync(swPath, swRaw.replace(/__BUILD_ID__/g, BUILD_ID));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), buildVersionManifestPlugin()],
  define: {
    __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
});
