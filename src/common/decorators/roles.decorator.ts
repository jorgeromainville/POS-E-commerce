import { SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const ROLES_KEY = 'roles';

/**
 * Declara los roles autorizados para un handler o controlador.
 * Ejemplo: @Roles(Role.ADMIN, Role.CASHIER)
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
