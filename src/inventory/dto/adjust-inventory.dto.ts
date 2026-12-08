import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { InventoryMovementType } from '../../generated/prisma/client.js';

export class AdjustInventoryDto {
  @ApiProperty({ enum: [InventoryMovementType.PURCHASE, InventoryMovementType.ADJUSTMENT, InventoryMovementType.RETURN] })
  @IsEnum([InventoryMovementType.PURCHASE, InventoryMovementType.ADJUSTMENT, InventoryMovementType.RETURN])
  type!: InventoryMovementType;

  @ApiProperty({ example: 10, minimum: 1, maximum: 99999 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99999)
  quantity!: number;

  @ApiPropertyOptional({ example: 5.5, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999.99)
  unitCost?: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional({ maxLength: 80, description: 'Clave de idempotencia' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  idempotencyKey?: string;
}
