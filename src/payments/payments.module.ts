import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { MockpayController } from './mockpay.controller.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [PaymentsController, MockpayController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
