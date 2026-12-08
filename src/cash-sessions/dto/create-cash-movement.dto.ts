import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CashMovementType } from '../../generated/prisma/client.js';

const MANUAL_MOVEMENT_TYPES = [
  CashMovementType.DEPOSIT,
  CashMovementType.WITHDRAWAL,
  CashMovementType.EXPENSE,
];

export class CreateCashMovementDto {
  @ApiProperty({
    enum: MANUAL_MOVEMENT_TYPES,
    description: 'Tipo de movimiento manual de caja',
  })
  @IsIn(MANUAL_MOVEMENT_TYPES)
  type!: CashMovementType;

  @ApiProperty({ example: 20, minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9_999_999.99)
  amount!: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}
