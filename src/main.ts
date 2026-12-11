import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import 'dotenv/config';
import { AppModule } from './app.module.js';
import { EnvVars } from './config/env.validation.js';
import { LoggingInterceptor } from './common/logging.interceptor.js';
import { TransformInterceptor } from './common/transform.interceptor.js';
import { PrismaExceptionFilter } from './prisma/prisma-exception.filter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const configService = app.get(ConfigService<EnvVars, true>);
  const port = configService.get('PORT', { infer: true });
  const corsOrigin = configService.get('CORS_ORIGIN', { infer: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.useGlobalFilters(new PrismaExceptionFilter());

  app.useGlobalInterceptors(
    new LoggingInterceptor(),
    new TransformInterceptor(),
  );

  app.enableCors({
    origin:
      corsOrigin === '*'
        ? true
        : corsOrigin.split(',').map((origin) => origin.trim()),
    credentials: true,
  });

  app.set('trust proxy', 1);
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('POS & E-commerce API')
    .setDescription(
      'Sistema híbrido de Punto de Venta y Comercio Electrónico. ' +
        'Autenticación JWT con roles ADMIN, CASHIER y CUSTOMER.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .addTag('Auth', 'Registro, login, refresh y perfil')
    .addTag('Users', 'Gestión de usuarios y roles')
    .addTag('Categories', 'Catálogo: categorías')
    .addTag('Products', 'Catálogo: productos e inventario disponible')
    .addTag('Health', 'Estado del servicio')
    .addTag(
      'Payments (MockPay)',
      'Pasarela sandbox: intención de pago, webhook y retorno',
    )
    .addServer(
      process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${port}`,
      'Servidor actual',
    )
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, documentFactory, {
    swaggerOptions: { persistAuthorization: true },
  });

  await app.listen(port, '0.0.0.0');
}

void bootstrap();
