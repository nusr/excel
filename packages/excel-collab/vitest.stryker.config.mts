import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.mts';

// Mutation runs reuse one worker, so every test file needs a fresh DOM to avoid
// selectors matching elements rendered by an earlier file.
export default mergeConfig(base, defineConfig({ test: { isolate: true } }));
