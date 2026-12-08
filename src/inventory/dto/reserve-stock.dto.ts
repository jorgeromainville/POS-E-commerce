import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsNotEmpty, MaxLength, MinLength } from 'class-validator';

export class ReserveStockDto {
  @ApiProperty({ example: 'clx123abc...' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(30)
  productId!: string;

  @ApiProperty({ example: 5, minimum: 1 })
  quantity!: number;

  @ApiPropertyOptional({ maxLength: 80, description: 'Clave de idempotencia' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  idempotencyKey?: string;
}
