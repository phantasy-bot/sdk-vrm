import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    react: 'src/react.ts',
  },
  format: ['cjs', 'esm'],
  clean: true,
  external: ['react', 'react-dom', 'react/jsx-runtime', 'three', '@pixiv/three-vrm'],
});
