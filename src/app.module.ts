import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { ProductsModule } from './products/products.module.js';
import { UsersModule } from './users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { CashSessionsModule } from './cash-sessions/cash-sessions.module.js';
import { SalesModule } from './sales/sales.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { CartModule } from './cart/cart.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { ShipmentsModule } from './shipments/shipments.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import {
  envValidationOptions,
  envValidationSchema,
} from './config/env.validation.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: (config: Record<string, unknown>) => {
        const { error, value } = envValidationSchema.validate(
          config,
          envValidationOptions,
        );
        if (error) {
          throw new Error(`Config validation error: ${error.message}`);
        }
        return value as unknown as Record<string, unknown>;
      },
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    CategoriesModule,
    ProductsModule,
    CashSessionsModule,
    SalesModule,
    InventoryModule,
    CartModule,
    OrdersModule,
    ShipmentsModule,
    PaymentsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
