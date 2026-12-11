import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';

export class MockpayWebhookDto {
  @ApiProperty({ example: 'payment.succeeded' })
  @IsString()
  event!: string;

  @ApiProperty({ example: '0cafe531-764c-4595-a907-21fc82c6533e' })
  @IsString()
  id!: string;

  @ApiProperty({ example: 21.99 })
  @IsNumber()
  amount!: number;

  @ApiProperty({ example: 'USD' })
  @IsString()
  currency!: string;

  @ApiProperty({ example: 'SUCCEEDED' })
  @IsString()
  status!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @IsString()
  failure_reason?: string | null;

  @ApiPropertyOptional({
    type: Object,
    example: { order_id: 'ORD-ABC123-456' },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiProperty({ example: '2026-12-11T12:00:00.000Z' })
  @IsDateString()
  created_at!: string;
}
