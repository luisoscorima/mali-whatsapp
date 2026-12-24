import { config } from 'dotenv';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, type Request, type Response } from 'express';
import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { perfHttpMiddleware } from './perf/perf-http.middleware';

config({ path: path.resolve(__dirname, '../../.env') });

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix('api', {
    exclude: [
      'health',
      { path: 'webhook', method: RequestMethod.ALL },
      { path: 'webhook/(.*)', method: RequestMethod.ALL },
    ],
  });
  // Solo aquí: los vouchers subidos viajan en base64 (hasta 8 MB cada uno; ONE recibe hasta 25 MB por envío); el resto sigue con el límite por defecto.
  // Envuelto: Nest omite su parser JSON global si ya ve un middleware llamado «jsonParser».
  const proofJson = json({ limit: '25mb' });
  app.use('/api/leads/payments/associate', (req: Request, res: Response, next: NextFunction) => proofJson(req, res, next));
  // Antes de guards Nest: captura tiempo total (auth incluida).
  app.use(perfHttpMiddleware);
  app.use(cookieParser());
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  await app.listen(process.env.API_PORT ?? 4000);
}
bootstrap();
