const config: import('vitest/config').UserConfig = {
  test: {
    include: ['src/**/*.spec.ts'],
    exclude: [
      'node_modules/**',
      'dist/**',
      'performance/**',
      '.watchwise-private-backups/**',
      'design-system/**',
      'watchwise-prototype/**',
    ],
  },
};

module.exports = config;
