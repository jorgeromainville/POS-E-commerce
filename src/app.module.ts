import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { PrismaModule } from './prisma/prisma.module';
import {
  envValidationOptions,
  envValidationSchema,
} from './config/env.validation';

/**
 * Día 1 (Viernes): fundación del proyecto.
 * El Día 2 (Lunes) incorpora AuthModule, UsersModule, CategoriesModule y
 * ProductsModule sobre esta misma base.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validationSchema: envValidationSchema,
      validationOptions: envValidationOptions,
    }),
    PrismaModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
