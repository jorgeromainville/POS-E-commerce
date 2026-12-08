import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client.js';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { CreateUserDto } from './create-user.dto.js';

export class UpdateUserDto extends PartialType(CreateUserDto) {
  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ description: 'Activa o desactiva la cuenta' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
