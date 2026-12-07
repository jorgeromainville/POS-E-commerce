import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

interface PrismaErrorResponse {
  statusCode: number;
  message: string;
}

function mapPrismaError(
  exception: Prisma.PrismaClientKnownRequestError,
): PrismaErrorResponse | null {
  switch (exception.code) {
    case 'P2002': {
      const target = exception.meta?.target;
      const fields = Array.isArray(target) ? target.join(', ') : String(target ?? 'único');
      return {
        statusCode: HttpStatus.CONFLICT,
        message: `Ya existe un registro con un valor duplicado (${fields})`,
      };
    }
    case 'P2025':
      return {
        statusCode: HttpStatus.NOT_FOUND,
        message: 'El registro solicitado no existe o ya fue eliminado',
      };
    case 'P2003':
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'El recurso relacionado no existe o está siendo utilizado',
      };
    case 'P2014':
      return {
        statusCode: HttpStatus.CONFLICT,
        message: 'La operación rompe una relación requerida entre registros',
      };
    default:
      return null;
  }
}

/**
 * Traduce errores conocidos de Prisma a respuestas HTTP consistentes.
 * A diferencia del repositorio base, no lanza excepciones desde el filtro:
 * escribe directamente la respuesta para evitar dobles manejo de errores.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(
    exception: Prisma.PrismaClientKnownRequestError,
    host: ArgumentsHost,
  ): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const mapped = mapPrismaError(exception);

    if (!mapped) {
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        success: false,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Error de base de datos no controlado',
        error: exception.code,
        timestamp: new Date().toISOString(),
        path: request.originalUrl,
      });
      return;
    }

    response.status(mapped.statusCode).json({
      success: false,
      statusCode: mapped.statusCode,
      message: mapped.message,
      error: exception.code,
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
    });
  }
}
