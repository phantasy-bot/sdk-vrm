import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    react: 'src/react.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    /^react\//,
    'three',
    /^three\//,
    '@pixiv/three-vrm',
    /^@pixiv\/three-vrm\//,
  ],
});
