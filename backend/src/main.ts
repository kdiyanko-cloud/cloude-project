import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { RealtimeGateway } from './realtime/realtime.gateway';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { cors: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }));
  await app.init();
  app.get(RealtimeGateway).attach(app.getHttpServer());
  const port = Number(process.env.PORT ?? 8080);
  await app.listen(port, '0.0.0.0');
  console.log(`Yoyo backend pornit pe :${port} (REST /api/v1, WebSocket /ws)`);
}
void bootstrap();
