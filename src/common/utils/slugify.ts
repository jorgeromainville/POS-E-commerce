/**
 * Convierte "Camisetas & Sudaderas" -> "camisetas-sudaderas".
 * Sin dependencias externas; soporta acentos y caracteres especiales.
 */
export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}
