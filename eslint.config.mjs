import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  ...nextCoreWebVitals,
  ...nextTypeScript,
  globalIgnores(['.*/**', 'dist/**', 'coverage/**', 'next-env.d.ts']),
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    ignores: ['src/agent/claude-gateway.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@anthropic-ai/sdk', '@anthropic-ai/sdk/**'],
              allowTypeImports: true,
              message: 'Call the Claude API through src/agent/claude-gateway.ts',
            },
          ],
        },
      ],
    },
  },
]);
