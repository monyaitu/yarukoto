import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { APP_VERSION } from './src/version';

export default defineConfig({
  // './' にしておくと、公開先のURLが https://○○.github.io/リポジトリ名/ のような形でも動く
  base: './',
  plugins: [
    react(),
    {
      // 公開中の最新バージョンをアプリが確かめられるよう version.json を出力する
      name: 'emit-version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION }) });
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
