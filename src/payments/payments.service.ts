import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InventoryMovementType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  Role,
  SaleChannel,
  SaleStatus,
} from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { EnvVars } from '../config/env.validation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentWebhookDto, QueryPaymentsDto } from './dto/payment.dto.js';
import { MockpayWebhookDto } from './dto/mockpay.dto.js';

const MOCKPAY_PROVIDER = 'MOCKPAY';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvVars, true>,
  ) {}

  async handleWebhook(dto: PaymentWebhookDto) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        OR: [{ reference: dto.externalReference }, { provider: dto.providerId }],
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

      if (
        dto.status === PaymentStatus.APPROVED &&
        payment.sale.status === SaleStatus.PENDING_PAYMENT
      ) {
        await tx.sale.update({
          where: { id: payment.saleId },
          data: { status: SaleStatus.PAID },
        });
      }

      if (
        dto.status === PaymentStatus.REJECTED &&
        payment.sale.status === SaleStatus.PENDING_PAYMENT
      ) {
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

  async createMockpayIntent(saleId: string, user: AuthenticatedUser) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: { payments: true },
    });

    if (!sale || sale.channel !== SaleChannel.ONLINE) {
      throw new NotFoundException('Pedido no encontrado');
    }

    if (user.role === Role.CUSTOMER && sale.customerId !== user.id) {
      throw new ForbiddenException('El pedido pertenece a otro cliente');
    }

    if (sale.status === SaleStatus.PAID) {
      throw new BadRequestException('El pedido ya está pagado');
    }

    if (sale.status === SaleStatus.CANCELLED || sale.status === SaleStatus.REFUNDED) {
      throw new BadRequestException('El pedido no admite un nuevo pago');
    }

    const secretKey = this.config.get('MOCKPAY_SECRET_KEY', { infer: true });

    if (!secretKey) {
      throw new ServiceUnavailableException(
        'MockPay no está configurado: falta MOCKPAY_SECRET_KEY',
      );
    }

    const apiUrl = this.config.get('MOCKPAY_API_URL', { infer: true }).replace(/\/$/, '');

    const intent = await this.requestMockpayIntent(
      apiUrl,
      secretKey,
      Number(sale.total),
      sale.code,
    );

    const existing =
      sale.payments.find((payment) => payment.provider === MOCKPAY_PROVIDER) ?? sale.payments[0];

    const data = {
      method: sale.paymentMethod,
      status: PaymentStatus.PENDING,
      amount: sale.total,
      provider: MOCKPAY_PROVIDER,
      reference: intent.transactionId,
      rawPayload: intent.raw,
      paidAt: null,
    };

    if (existing) {
      await this.prisma.payment.update({
        where: { id: existing.id },
        data,
      });
    } else {
      await this.prisma.payment.create({
        data: { saleId: sale.id, ...data },
      });
    }

    return {
      saleId: sale.id,
      orderCode: sale.code,
      amount: Number(sale.total),
      currency: 'USD',
      transactionId: intent.transactionId,
      checkoutUrl: intent.checkoutUrl,
    };
  }

  async handleMockpayWebhook(dto: MockpayWebhookDto) {
    const raw = (dto ?? {}) as Partial<MockpayWebhookDto>;
    const transactionId = typeof raw.id === 'string' ? raw.id.trim() : '';
    const status = typeof raw.status === 'string' ? raw.status.toUpperCase() : '';
    const event = typeof raw.event === 'string' ? raw.event : '';
    const metadata = raw.metadata ?? {};
    const orderCode = typeof metadata.order_id === 'string' ? metadata.order_id.trim() : '';

    if (!transactionId) {
      throw new BadRequestException('El webhook no incluye el id de la transacción');
    }

    if (!orderCode) {
      throw new BadRequestException('El webhook no incluye metadata.order_id');
    }

    if (!status) {
      throw new BadRequestException('El webhook no incluye el estado del pago');
    }

    const sale = await this.prisma.sale.findUnique({
      where: { code: orderCode },
      include: { payments: true, items: true },
    });

    if (!sale || sale.channel !== SaleChannel.ONLINE) {
      throw new NotFoundException('Pedido no encontrado para el webhook de MockPay');
    }

    const payment =
      sale.payments.find((item) => item.reference === transactionId) ??
      sale.payments.find((item) => item.provider === MOCKPAY_PROVIDER) ??
      sale.payments[0];

    if (!payment) {
      throw new NotFoundException('Pago no encontrado para el pedido del webhook');
    }

    if (
      sale.status === SaleStatus.PAID ||
      sale.status === SaleStatus.CANCELLED ||
      sale.status === SaleStatus.REFUNDED
    ) {
      return {
        received: true,
        ignored: true,
        orderCode: sale.code,
        paymentStatus: payment.status,
        saleStatus: sale.status,
      };
    }

    const approved = status === 'SUCCEEDED' || event === 'payment.succeeded';
    const nextStatus = approved ? PaymentStatus.APPROVED : PaymentStatus.REJECTED;

    if (payment.status === nextStatus) {
      return {
        received: true,
        duplicated: true,
        orderCode: sale.code,
        paymentStatus: payment.status,
        saleStatus: sale.status,
      };
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextStatus,
          provider: MOCKPAY_PROVIDER,
          reference: transactionId,
          rawPayload: raw as unknown as Prisma.InputJsonValue,
          paidAt: approved ? new Date() : null,
        },
      });

      let saleStatus = sale.status;

      if (approved && sale.status === SaleStatus.PENDING_PAYMENT) {
        for (const item of sale.items) {
          const rows = await tx.$queryRaw<Array<{ stock: number }>>`
            UPDATE "products"
            SET "stock" = "stock" - ${item.quantity}
            WHERE "id" = ${item.productId}
              AND "is_active" = true
              AND "stock" >= ${item.quantity}
            RETURNING "stock"
          `;

          if (rows.length === 0) {
            throw new ConflictException(
              `Stock insuficiente para ${item.productName} al confirmar el pago`,
            );
          }

          const stockAfter = rows[0].stock;

          await tx.inventoryMovement.create({
            data: {
              productId: item.productId,
              userId: sale.customerId,
              saleId: sale.id,
              type: InventoryMovementType.SALE,
              quantity: -item.quantity,
              stockBefore: stockAfter + item.quantity,
              stockAfter,
              unitCost: item.unitCost,
              reference: sale.code,
              note: 'Venta online pagada con MockPay',
            },
          });
        }

        const updated = await tx.sale.update({
          where: { id: sale.id },
          data: { status: SaleStatus.PAID },
        });

        saleStatus = updated.status;
      }

      return {
        received: true,
        duplicated: false,
        orderCode: sale.code,
        paymentStatus: nextStatus,
        saleStatus,
      };
    });
  }

  private async requestMockpayIntent(
    apiUrl: string,
    secretKey: string,
    amount: number,
    orderCode: string,
  ) {
    let response: Response;

    try {
      response = await fetch(`${apiUrl}/api/v1/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount,
          currency: 'USD',
          metadata: { order_id: orderCode },
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new BadGatewayException('No se pudo contactar la pasarela MockPay');
    }

    const payload = (await response.json().catch(() => null)) as {
      id_transaccion?: string;
      checkout_url?: string;
    } | null;

    if (!response.ok || !payload?.id_transaccion || !payload?.checkout_url) {
      throw new BadGatewayException(
        `MockPay rechazó la creación del pago (HTTP ${response.status})`,
      );
    }

    return {
      transactionId: payload.id_transaccion,
      checkoutUrl: payload.checkout_url,
      raw: payload as unknown as Prisma.InputJsonValue,
    };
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
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async findBySale(saleId: string) {
    return this.prisma.payment.findMany({
      where: { saleId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
