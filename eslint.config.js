const ts = require('typescript-eslint');
module.exports = [
  ...ts.configs.recommended.map((rule) => ({ ...rule, files: ['src/**/*.ts', 'webview/**/*.d.ts'] })),
  {
    files: ['**/*.js', '**/*.ts'],
    rules: {
      'no-debugger': 'error',
      'no-constant-condition': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-fallthrough': 'error',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['**/*.js'],
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_' }], 'no-redeclare': 'error' },
  },
];
