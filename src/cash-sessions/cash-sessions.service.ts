import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashMovementType,
  CashSessionStatus,
  Prisma,
  Role,
} from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CloseCashSessionDto } from './dto/close-cash-session.dto.js';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto.js';
import { OpenCashSessionDto } from './dto/open-cash-session.dto.js';
import { QueryCashSessionsDto } from './dto/query-cash-sessions.dto.js';

const SESSION_INCLUDE = {
  user: {
    select: { id: true, fullName: true, email: true },
  },
} satisfies Prisma.CashSessionInclude;

const CASH_IN_TYPES: CashMovementType[] = [
  CashMovementType.SALE,
  CashMovementType.DEPOSIT,
];

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

@Injectable()
export class CashSessionsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryCashSessionsDto) {
    const where: Prisma.CashSessionWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }
    if (query.terminalId) {
      where.terminalId = query.terminalId;
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.cashSession.findMany({
        where,
        include: SESSION_INCLUDE,
        orderBy: { openedAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.cashSession.count({ where }),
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

  async findCurrent(user: AuthenticatedUser, terminalId = 'POS-01') {
    const session = await this.prisma.cashSession.findFirst({
      where: { terminalId, status: CashSessionStatus.OPEN },
      include: SESSION_INCLUDE,
    });

    if (!session) {
      return null;
    }

    this.assertAccess(session.userId, user);

    return this.withExpectedCash(session);
  }

  async findOne(id: string, user: AuthenticatedUser) {
    const session = await this.prisma.cashSession.findUnique({
      where: { id },
      include: {
        ...SESSION_INCLUDE,
        movements: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!session) {
      throw new NotFoundException('Sesión de caja no encontrada');
    }

    this.assertAccess(session.userId, user);

    return {
      ...session,
      expectedCash: this.calculateExpectedCash(
        session.openingAmount,
        session.movements,
      ),
    };
  }

  async open(dto: OpenCashSessionDto, user: AuthenticatedUser) {
    const terminalId = dto.terminalId?.trim() || 'POS-01';

    const openSession = await this.prisma.cashSession.findFirst({
      where: { terminalId, status: CashSessionStatus.OPEN },
      select: { id: true },
    });

    if (openSession) {
      throw new ConflictException(
        `Ya existe una caja abierta en el terminal ${terminalId}`,
      );
    }

    try {
      const session = await this.prisma.cashSession.create({
        data: {
          userId: user.id,
          terminalId,
          openingAmount: dto.openingAmount,
          openingNotes: dto.openingNotes?.trim(),
        },
        include: SESSION_INCLUDE,
      });

      return this.withExpectedCash(session);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `Ya existe una caja abierta en el terminal ${terminalId}`,
        );
      }
      throw error;
    }
  }

  async close(id: string, dto: CloseCashSessionDto, user: AuthenticatedUser) {
    const session = await this.findRaw(id);

    if (session.status === CashSessionStatus.CLOSED) {
      throw new BadRequestException('La caja ya se encuentra cerrada');
    }

    this.assertAccess(session.userId, user);

    const movements = await this.prisma.cashMovement.findMany({
      where: { cashSessionId: id },
      select: { type: true, amount: true },
    });

    const expectedCash = this.calculateExpectedCash(
      session.openingAmount,
      movements,
    );
    const difference = round2(dto.countedCash - expectedCash);

    return this.prisma.cashSession.update({
      where: { id },
      data: {
        status: CashSessionStatus.CLOSED,
        expectedCash,
        countedCash: dto.countedCash,
        difference,
        closingNotes: dto.closingNotes?.trim(),
        closedAt: new Date(),
      },
      include: SESSION_INCLUDE,
    });
  }

  async addMovement(
    id: string,
    dto: CreateCashMovementDto,
    user: AuthenticatedUser,
  ) {
    const session = await this.findRaw(id);

    if (session.status !== CashSessionStatus.OPEN) {
      throw new BadRequestException('La caja está cerrada');
    }

    this.assertAccess(session.userId, user);

    return this.prisma.cashMovement.create({
      data: {
        cashSessionId: id,
        userId: user.id,
        type: dto.type,
        amount: dto.amount,
        description: dto.description?.trim(),
      },
    });
  }

  async listMovements(id: string, user: AuthenticatedUser) {
    const session = await this.findRaw(id);
    this.assertAccess(session.userId, user);

    return this.prisma.cashMovement.findMany({
      where: { cashSessionId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async findRaw(id: string) {
    const session = await this.prisma.cashSession.findUnique({ where: { id } });

    if (!session) {
      throw new NotFoundException('Sesión de caja no encontrada');
    }

    return session;
  }

  private assertAccess(sessionUserId: string, user: AuthenticatedUser): void {
    if (user.role !== Role.ADMIN && sessionUserId !== user.id) {
      throw new ForbiddenException('Esta caja pertenece a otro usuario');
    }
  }

  private async withExpectedCash<
    T extends { id: string; openingAmount: Prisma.Decimal },
  >(session: T) {
    const movements = await this.prisma.cashMovement.findMany({
      where: { cashSessionId: session.id },
      select: { type: true, amount: true },
    });

    return {
      ...session,
      expectedCash: this.calculateExpectedCash(
        session.openingAmount,
        movements,
      ),
    };
  }

  private calculateExpectedCash(
    openingAmount: Prisma.Decimal | number,
    movements: Array<{
      type: CashMovementType;
      amount: Prisma.Decimal | number;
    }>,
  ): number {
    let expected = Number(openingAmount);

    for (const movement of movements) {
      const amount = Number(movement.amount);
      expected += CASH_IN_TYPES.includes(movement.type) ? amount : -amount;
    }

    return round2(expected);
  }
}
