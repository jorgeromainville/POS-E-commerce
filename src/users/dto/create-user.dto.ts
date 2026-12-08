import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client.js';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'cajero@pos.com', maxLength: 120 })
  @IsEmail({}, { message: 'El email no tiene un formato válido' })
  @MaxLength(120)
  email!: string;

  @ApiProperty({
    example: 'Cajero123',
    minLength: 8,
    description: 'Mínimo 8 caracteres, una mayúscula, una minúscula y un número',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message:
      'La contraseña debe incluir al menos una mayúscula, una minúscula y un número',
  })
  password!: string;

  @ApiProperty({ example: 'Ana Pérez', minLength: 3, maxLength: 120 })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  fullName!: string;

  @ApiPropertyOptional({ example: '+593987654321' })
  @IsOptional()
  @IsPhoneNumber(undefined, { message: 'El teléfono no es válido' })
  phone?: string;

  @ApiPropertyOptional({ enum: Role, default: Role.CUSTOMER })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;
}
