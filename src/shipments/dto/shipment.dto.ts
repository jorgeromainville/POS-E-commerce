import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength, IsDateString } from 'class-validator';
import { DeliveryType, SaleStatus } from '../../generated/prisma/client.js';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

export class UpdateDeliveryDto {
  @ApiProperty({ enum: ['PREPARING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'PAID', 'PENDING_PAYMENT'] })
  @IsEnum(['PREPARING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'PAID', 'PENDING_PAYMENT'])
  status!: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Código de seguimiento (requerido si SHIPPED)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @MinLength(1)
  trackingCode?: string;

  @ApiPropertyOptional({ maxLength: 300, description: 'Notas de la actualización' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class QueryShipmentsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SaleStatus })
  @IsOptional()
  @IsEnum(SaleStatus)
  status?: SaleStatus;

  @ApiPropertyOptional({ enum: DeliveryType })
  @IsOptional()
  @IsEnum(DeliveryType)
  deliveryType?: DeliveryType;

  @ApiPropertyOptional({ example: '2026-12-08T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-08T23:59:59.999Z' })
  @IsOptional()
  @IsDateString()
  to?: string;
}
