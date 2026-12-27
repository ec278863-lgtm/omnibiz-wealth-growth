process.env.NODE_ENV = 'test';
process.env.ALLOW_MOCK_PAYMENTS = 'true';
process.env.PAYSTACK_SECRET_KEY = '';
process.env.LOG_LEVEL = 'error';
process.env.STORAGE_PROVIDER = 'local';
process.env.LOCAL_STORAGE_DIR = require('path').join(require('os').tmpdir(), 'omnibiz-test-storage');
process.env.MAX_UPLOAD_MB = '1';
// Older tests sign in with main-app style tokens
process.env.EXTERNAL_JWT = 'true';
process.env.RATE_LIMIT_MAX = '10000';
process.env.AUTH_ATTEMPTS_PER_15_MIN = '1000';
