import path from 'path';
import { deploymentProblems } from './config/environment';
import { stagingGate } from './api/middleware/stagingGate';
import { getStorage } from './adapters/storage';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { logger } from './utils/logger';
import { errorHandler } from './api/middleware/errorHandler';
import authRouter from './api/routes/auth';
import { productFiles, fileRouter, moderationRouter } from './api/routes/files';
import productsRouter from './api/routes/products';
import storefrontsRouter from './api/routes/storefronts';
import demoRouter from './demo/demoRoutes';
import bundlesRouter from './api/routes/bundles';
import ordersRouter from './api/routes/orders';
import webhooksRouter from './api/routes/webhooks';
import { listAvailableAdapters } from './adapters/payments';

const VERSION = '0.7.0';
const app = express();
app.set('trust proxy', config.trustProxy);
// Outside development, Express must never add error details of its own.
if (!config.isLocal) app.set('env', 'production');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'img-src': ["'self'", 'data:', 'https:'],
      // Plain http is only used for local demos.
      ...(config.allowMockPayments ? { 'upgrade-insecure-requests': null } : {}),
    },
  },
}));
if (config.stagingPassword) app.use(stagingGate(config.stagingPassword));
// The web app is served before the API rate limit so page files never use it up.
app.use(express.static(path.join(__dirname, '..', 'public')));
// The web app is same-origin. Other websites get no access unless listed.
app.use(cors({ origin: config.corsOrigins, credentials: true }));
app.use(rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
}));

// Webhooks need raw body for signature verification
app.use('/webhooks', express.json({
  verify: (req: any, _res, buf) => { req.rawBody = buf.toString('utf8'); },
}), webhooksRouter);

app.use(express.json({ limit: '200kb' }));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    module: 'omnibiz-wealth-growth',
    version: VERSION,
    environment: config.env,
    payments: listAvailableAdapters(),
  });
});

app.use('/api/v1/products', productFiles);
app.use('/api/v1/products', productsRouter);
app.use('/api/v1/files', fileRouter);
app.use('/api/v1/moderation', moderationRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/storefronts', storefrontsRouter);
if (config.allowMockPayments) app.use('/api/v1/demo', demoRouter);
app.use('/api/v1/bundles', bundlesRouter);
app.use('/api/v1/orders', ordersRouter);

app.use(errorHandler);

if (require.main === module) {
  if (config.env === 'production') {
    const problems = deploymentProblems(process.env, 'production');
    if (problems.length) throw new Error(`Production cannot start:\n- ${problems.join('\n- ')}`);
  }
  getStorage(); // a wrong storage setting stops the start, not the first upload
  app.listen(config.port, () => {
    logger.info(`OMNIBIZ Wealth & Growth v${VERSION} listening on :${config.port}`);
  });
}

export default app;
