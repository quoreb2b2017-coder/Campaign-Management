import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app.module';

/**
 * Optional background worker. Jobs are rows in the Supabase database (import_jobs), and the API already
 * polls them itself. Run this as well when you want imports processed outside the API process; set
 * JOBS_DISABLED=true on the API then. Several processes can poll safely (FOR UPDATE SKIP LOCKED).
 */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn', 'log'] });
  Logger.log('Leadsmatics worker started (polling the Supabase job queue)', 'Worker');
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

bootstrap();
