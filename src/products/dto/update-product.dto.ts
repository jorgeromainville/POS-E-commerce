import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateProductDto } from './create-product.dto';

/**
 * El stock NO se modifica desde el CRUD de catálogo.
 * Cualquier entrada/salida debe pasar por InventoryModule (Rama 3),
 * que genera un InventoryMovement y garantiza el stock >= 0.
 */
export class UpdateProductDto extends PartialType(
  OmitType(CreateProductDto, ['stock'] as const),
) {}
