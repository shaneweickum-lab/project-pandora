import { defineConfig } from 'vitest/config';
// Manual, network-dependent checks (real model download + inference). Run: npx vitest run --config vitest.live.config.ts
export default defineConfig({ test: { include: ['tests/live/**/*.live.test.ts'], environment: 'node', testTimeout: 600000, hookTimeout: 600000 } });
