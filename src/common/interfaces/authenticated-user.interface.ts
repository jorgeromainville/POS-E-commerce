import { Role } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  fullName: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  type: 'refresh';
}

/** Objeto que Passport adjunta en `request.user`. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  fullName: string;
}
