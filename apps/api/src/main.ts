import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as trpcExpress from '@trpc/server/adapters/express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { createDb, runMigrations } from '@invoices/db';
import { AppModule } from './app.module';
import { env } from './env';
import { appRouter } from './trpc/app-router';
import { createContextFactory } from './trpc/context';
import { createFilesRouter } from './rest/files';
import { TRUST_PROXY } from './trpc/trust-proxy';

async function bootstrap() {
  await runMigrations(env.databaseUrl);
  const db = createDb(env.databaseUrl);

  // Disable Nest's default body parser (100kb JSON limit) so we can register
  // one with a higher limit — the signature upload endpoint sends base64
  // image payloads that can exceed the default well before 1 MB.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.set('trust proxy', TRUST_PROXY);
  app.useBodyParser('json', { limit: '2mb' });
  app.use(cookieParser());
  app.enableCors({ origin: env.webOrigin, credentials: true });
  app.use(
    '/trpc',
    trpcExpress.createExpressMiddleware({
      router: appRouter,
      createContext: createContextFactory(db),
      onError: ({ path, error }) => {
        if (error.code !== 'INTERNAL_SERVER_ERROR') return;
        // A failed query has the database's error as its cause; its own message holds the parameters.
        console.error(`tRPC ${path}:`, error.cause?.cause ?? error.cause ?? error);
      },
    }),
  );
  app.use('/files', createFilesRouter(db));
  await app.listen(env.apiPort);
  console.log(`API listening on http://localhost:${env.apiPort}`);
}
bootstrap().catch((e) => {
  console.error(e);
  process.exit(1);
});
