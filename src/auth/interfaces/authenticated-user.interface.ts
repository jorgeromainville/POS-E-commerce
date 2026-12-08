import { Role } from '../../generated/prisma/client.js';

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

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  fullName: string;
}
