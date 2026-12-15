import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const path = file => fileURLToPath(new URL(file, import.meta.url));
export default defineConfig({
  root: path('./'),
  server: { host: '127.0.0.1', fs: { allow: [path('../')] } },
  resolve: {
    alias: [
      { find: '@getpaseo/plugin/client/ui', replacement: path('./stubs/plugin-ui.tsx') },
      { find: '@getpaseo/plugin/client', replacement: path('./stubs/plugin-client.ts') },
      { find: /^react-native$/, replacement: 'react-native-web' },
    ],
    dedupe: ['react', 'react-dom', 'react-native-web'],
  },
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { include: ['react', 'react/jsx-runtime', 'react-dom/client', 'react-native-web', 'lucide-react'] },
});
