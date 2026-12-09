import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap';
import { config } from './config';

async function bootstrap() {
  const app = await createApp();
  await app.listen(config.port, '0.0.0.0');
  Logger.log(`Leadsmatics API listening on :${config.port} (${config.env})`, 'Bootstrap');
}

bootstrap();
