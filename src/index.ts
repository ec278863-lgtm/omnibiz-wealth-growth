import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { logger } from './utils/logger';
import { errorHandler } from './api/middleware/errorHandler';
import productsRouter from './api/routes/products';
import bundlesRouter from './api/routes/bundles';
import ordersRouter from './api/routes/orders';
import webhooksRouter from './api/routes/webhooks';
import { listAvailableAdapters } from './adapters/payments';

const app = express();

app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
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

app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    module: 'omnibiz-wealth-growth',
    version: '0.2.0',
    payments: listAvailableAdapters(),
  });
});

app.use('/api/v1/products', productsRouter);
app.use('/api/v1/bundles', bundlesRouter);
app.use('/api/v1/orders', ordersRouter);

app.use(errorHandler);

if (require.main === module) {
  app.listen(config.port, () => {
    logger.info(`OMNIBIZ Wealth & Growth v0.2.0 listening on :${config.port}`);
  });
}

export default app;
