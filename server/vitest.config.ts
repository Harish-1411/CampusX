import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/globalSetup.ts'],
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    pool: 'forks',
    hookTimeout: 120_000,
    testTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-only-access-secret-0123456789-abcdefghijklmnop',
      BOOTSTRAP_TOKEN: 'test-only-bootstrap-token-0123456789abcdef',
      BCRYPT_ROUNDS: '4',
      RATE_LIMIT_ENABLED: 'false',
      MAX_LOGIN_ATTEMPTS: '5',
      LOCKOUT_MINUTES: '15',
      CLIENT_ORIGINS: 'http://localhost:5173',
      APP_URL: 'http://localhost:5173',
      CHAT_UPLOAD_DIR: '.test-uploads/chat',
      RESUME_UPLOAD_DIR: '.test-uploads/resumes',
      AI_RETRY_BASE_MS: '5',
      AI_MAX_RETRIES: '2',
      PRESENCE_GRACE_SECONDS: '0',
      MAINTENANCE_ENABLED: 'false',
      ANALYTICS_CACHE_SECONDS: '0',
    },
  },
});
