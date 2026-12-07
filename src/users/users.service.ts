import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { QueryUsersDto } from './dto/query-users.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserDto } from './dto/update-user.dto';

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const passwordHash = await bcrypt.hash(dto.password, 12);

    return this.prisma.user.create({
      data: {
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        fullName: dto.fullName.trim(),
        phone: dto.phone,
        role: dto.role ?? Role.CUSTOMER,
      },
      select: PUBLIC_USER_SELECT,
    });
  }

  async findAll(query: QueryUsersDto) {
    const where: Prisma.UserWhereInput = {};

    if (query.search) {
      where.OR = [
        { email: { contains: query.search, mode: 'insensitive' } },
        { fullName: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.role) where.role = query.role;
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PUBLIC_USER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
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

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: PUBLIC_USER_SELECT,
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return user;
  }

  /** Uso interno de autenticación: incluye el hash de la contraseña. */
  findByEmailWithPassword(email: string) {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });
  }

  /** Uso interno de Passport: solo usuarios activos. */
  findActiveById(id: string) {
    return this.prisma.user.findFirst({
      where: { id, isActive: true },
      select: PUBLIC_USER_SELECT,
    });
  }

  async update(id: string, dto: UpdateUserDto) {
    const current = await this.findOne(id);

    if (current.role === Role.ADMIN && dto.role && dto.role !== Role.ADMIN) {
      await this.assertNotLastAdmin(current.id);
    }
    if (current.role === Role.ADMIN && dto.isActive === false) {
      await this.assertNotLastAdmin(current.id);
    }

    const data: Prisma.UserUpdateInput = {
      email: dto.email?.toLowerCase().trim(),
      fullName: dto.fullName?.trim(),
      phone: dto.phone,
      role: dto.role,
      isActive: dto.isActive,
    };

    if (dto.password) {
      data.passwordHash = await bcrypt.hash(dto.password, 12);
    }

    return this.prisma.user.update({
      where: { id },
      data,
      select: PUBLIC_USER_SELECT,
    });
  }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    await this.findOne(id);

    return this.prisma.user.update({
      where: { id },
      data: {
        fullName: dto.fullName?.trim(),
        phone: dto.phone,
      },
      select: PUBLIC_USER_SELECT,
    });
  }

  async remove(id: string, actorId: string) {
    if (id === actorId) {
      throw new BadRequestException('No puedes desactivar tu propia cuenta');
    }

    const current = await this.findOne(id);
    if (current.role === Role.ADMIN) {
      await this.assertNotLastAdmin(current.id);
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { isActive: false },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    return { id, isActive: false };
  }

  private async assertNotLastAdmin(targetId: string): Promise<void> {
    const otherAdmins = await this.prisma.user.count({
      where: {
        role: Role.ADMIN,
        isActive: true,
        id: { not: targetId },
      },
    });

    if (otherAdmins === 0) {
      throw new BadRequestException(
        'No puedes dejar el sistema sin al menos un administrador activo',
      );
    }
  }
}
