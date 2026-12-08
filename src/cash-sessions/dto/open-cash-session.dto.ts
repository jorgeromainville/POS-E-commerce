import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class OpenCashSessionDto {
  @ApiPropertyOptional({ example: 'POS-01', default: 'POS-01', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  terminalId?: string;

  @ApiProperty({
    example: 100,
    minimum: 0,
    description: 'Fondo inicial con el que se abre la caja',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999.99)
  openingAmount!: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  openingNotes?: string;
}
