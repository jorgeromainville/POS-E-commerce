import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  SaleChannel,
  SaleStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentWebhookDto, QueryPaymentsDto } from './dto/payment.dto.js';

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async handleWebhook(dto: PaymentWebhookDto) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        OR: [
          { reference: dto.externalReference },
          { provider: dto.providerId },
        ],
        method: dto.method,
      },
      include: { sale: true },
    });

    if (!payment) {
      throw new NotFoundException('Pago no encontrado para la referencia provista');
    }

    if (payment.status === PaymentStatus.APPROVED && dto.status === PaymentStatus.APPROVED) {
      return payment;
    }

    return this.prisma.$transaction(async (tx) => {
      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: dto.status,
          provider: dto.providerId ?? payment.provider,
          reference: dto.externalReference ?? payment.reference,
          rawPayload: dto.rawPayload as Prisma.InputJsonValue,
          paidAt: dto.status === PaymentStatus.APPROVED ? new Date() : null,
        },
      });

      if (dto.status === PaymentStatus.APPROVED && payment.sale.status === SaleStatus.PENDING_PAYMENT) {
        await tx.sale.update({
          where: { id: payment.saleId },
          data: { status: SaleStatus.PAID },
        });
      }

      if (dto.status === PaymentStatus.REJECTED && payment.sale.status === SaleStatus.PENDING_PAYMENT) {
        await tx.sale.update({
          where: { id: payment.saleId },
          data: { status: SaleStatus.CANCELLED, cancelReason: 'Pago rechazado' },
        });
      }

      return tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: { sale: true },
      });
    });
  }

  async findAll(query: QueryPaymentsDto) {
    const where: Prisma.PaymentWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }
    if (query.method) {
      where.method = query.method;
    }
    if (query.from || query.to) {
      where.paidAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        include: { sale: { select: { id: true, code: true, total: true, channel: true } } },
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return {
      items,
      meta: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) },
    };
  }

  async findBySale(saleId: string) {
    return this.prisma.payment.findMany({
      where: { saleId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
