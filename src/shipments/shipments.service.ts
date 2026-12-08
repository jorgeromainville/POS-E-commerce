import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DeliveryType,
  Prisma,
  Role,
  SaleChannel,
  SaleStatus,
} from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryShipmentsDto, UpdateDeliveryDto } from './dto/shipment.dto.js';

const SALE_WITH_DELIVERY_INCLUDE = {
  items: { include: { product: { select: { name: true, sku: true } } } },
  customer: { select: { fullName: true, email: true, phone: true } },
  payments: true,
} satisfies Prisma.SaleInclude;

@Injectable()
export class ShipmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryShipmentsDto) {
    const where: Prisma.SaleWhereInput = {
      channel: SaleChannel.ONLINE,
      deliveryType: { not: DeliveryType.PICKUP },
    };

    if (query.status) {
      where.status = query.status;
    }
    if (query.deliveryType) {
      where.deliveryType = query.deliveryType;
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.sale.findMany({
        where,
        include: SALE_WITH_DELIVERY_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.sale.count({ where }),
    ]);

    return {
      items,
      meta: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) },
    };
  }

  async findByOrder(orderId: string, user: AuthenticatedUser) {
    const order = await this.prisma.sale.findUnique({
      where: { id: orderId },
      include: SALE_WITH_DELIVERY_INCLUDE,
    });

    if (!order) {
      throw new NotFoundException('Pedido no encontrado');
    }

    if (order.channel !== SaleChannel.ONLINE) {
      throw new BadRequestException('El envío solo aplica a pedidos online');
    }

    if (user.role === Role.CUSTOMER && order.customerId !== user.id) {
      throw new ForbiddenException('El pedido pertenece a otro cliente');
    }

    return order;
  }

  async updateStatus(
    orderId: string,
    dto: UpdateDeliveryDto,
    user: AuthenticatedUser,
  ) {
    const order = await this.prisma.sale.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, channel: true, deliveryType: true, trackingCode: true },
    });

    if (!order || order.channel !== SaleChannel.ONLINE) {
      throw new NotFoundException('Pedido online no encontrado');
    }

    if (dto.status === 'SHIPPED' && !dto.trackingCode?.trim() && !order.trackingCode) {
      throw new BadRequestException('El código de seguimiento es obligatorio al marcar como enviado');
    }

    const validTransitions: Record<string, string[]> = {
      PENDING_PAYMENT: ['PREPARING', 'CANCELLED'],
      PAID: ['PREPARING', 'CANCELLED'],
      PREPARING: ['SHIPPED', 'CANCELLED'],
      SHIPPED: ['DELIVERED'],
      DELIVERED: [],
      CANCELLED: [],
    };

    const currentStatus = order.status;
    const targetStatus = dto.status as SaleStatus;

    if (!validTransitions[currentStatus]?.includes(targetStatus)) {
      throw new BadRequestException(`Transición inválida: ${currentStatus} -> ${targetStatus}`);
    }

    return this.prisma.$transaction(async (tx) => {
      const updateData: Prisma.SaleUpdateInput = {
        status: targetStatus,
        ...(dto.trackingCode?.trim() ? { trackingCode: dto.trackingCode.trim() } : {}),
        ...(dto.notes?.trim() ? { notes: dto.notes.trim() } : {}),
        ...(targetStatus === SaleStatus.SHIPPED ? { shippedAt: new Date() } : {}),
        ...(targetStatus === SaleStatus.DELIVERED ? { deliveredAt: new Date() } : {}),
        ...(targetStatus === SaleStatus.CANCELLED ? { cancelledAt: new Date(), cancelReason: dto.notes?.trim() ?? 'Cancelado por admin' } : {}),
      };

      const updated = await tx.sale.update({
        where: { id: orderId },
        data: updateData,
        include: SALE_WITH_DELIVERY_INCLUDE,
      });

      return updated;
    });
  }
}
