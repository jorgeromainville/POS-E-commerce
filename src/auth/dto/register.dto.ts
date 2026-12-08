import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'cliente@correo.com', maxLength: 120 })
  @IsEmail({}, { message: 'El email no tiene un formato válido' })
  @MaxLength(120)
  email!: string;

  @ApiProperty({
    example: 'Cliente123',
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

  @ApiProperty({ example: 'María López', minLength: 3, maxLength: 120 })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  fullName!: string;

  @ApiPropertyOptional({ example: '+593987654321' })
  @IsOptional()
  @IsPhoneNumber(undefined, { message: 'El teléfono no es válido' })
  phone?: string;
}
