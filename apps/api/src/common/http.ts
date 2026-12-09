import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  PipeTransform,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError, ZodTypeAny, z } from 'zod';

/** Validates a body or query against a shared contracts schema. */
export class ZodPipe<T extends ZodTypeAny> implements PipeTransform {
  constructor(private schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value);
    if (!r.success) throw r.error;
    return r.data;
  }
}

/** A business-rule failure with a stable code (RFC 9457 problem details). */
export class AppError extends HttpException {
  constructor(code: string, message: string, status = HttpStatus.UNPROCESSABLE_ENTITY, details?: unknown) {
    super({ code, message, details }, status);
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`, HttpStatus.NOT_FOUND);
export const badRequest = (message: string) => new BadRequestException({ code: 'BAD_REQUEST', message });

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private log = new Logger('API');
  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    let status = 500;
    let body: Record<string, unknown> = { code: 'INTERNAL', message: 'Something went wrong' };

    if (err instanceof ZodError) {
      status = 400;
      body = {
        code: 'VALIDATION',
        message: 'Some fields need attention',
        fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      const r = err.getResponse();
      body = typeof r === 'string' ? { code: HttpStatus[status] ?? 'ERROR', message: r } : { code: HttpStatus[status] ?? 'ERROR', ...(r as object) };
      if (Array.isArray(body.message)) body.message = (body.message as string[]).join('; ');
    } else if (isPgError(err)) {
      if (err.code === '23505') {
        status = 409;
        body = { code: 'DUPLICATE', message: 'That record already exists', constraint: err.constraint };
      } else if (err.code === '23503') {
        status = 409;
        body = { code: 'IN_USE', message: 'This record is linked to other records' };
      } else if (err.code === 'P0001') {
        status = 409;
        body = { code: 'LOCKED', message: err.message };
      } else this.log.error(err);
    } else {
      this.log.error(err instanceof Error ? err.stack : err);
    }
    res
      .status(status)
      .type('application/problem+json')
      .json({ status, instance: req.originalUrl, ...body });
  }
}

function isPgError(e: unknown): e is { code: string; constraint?: string; message: string } {
  return typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' && /^[0-9A-Z]{5}$/.test((e as { code: string }).code);
}

export function paginate<T>(items: T[], total: number, page: number, pageSize: number) {
  return { items, total, page, pageSize };
}

export const offset = (page: number, pageSize: number) => (page - 1) * pageSize;

export const today = () => new Date().toISOString().slice(0, 10);

export function clientIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() ?? req.socket.remoteAddress ?? '';
}
