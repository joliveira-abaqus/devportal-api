import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import * as Sentry from '@sentry/node';

import { env } from './config/env';
import healthRoutes from './routes/health.routes';
import authRoutes from './routes/auth.routes';
import requestsRoutes from './routes/requests.routes';
import usersRoutes from './routes/users.routes';
import { errorMiddleware, notFoundMiddleware } from './middleware/error.middleware';

const app = express();

// Sentry
if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: 1.0,
  });
}

// Middleware global
app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

// Rotas
app.use(healthRoutes);
app.use(authRoutes);
app.use(requestsRoutes);
app.use(usersRoutes);

// Rota não encontrada e error handler global
app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;
