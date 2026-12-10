import { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodType, ZodError } from 'zod';
import { ERROR_CODES, ValidationIssue, sendError } from '../types';

export type ValidationTarget = 'body' | 'query' | 'params';

export function formatZodIssues(error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function validate(
  schema: ZodType<unknown>,
  target: ValidationTarget = 'body',
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      schema.parse(req[target]);
      next();
    } catch (error: unknown) {
      if (error instanceof ZodError) {
        sendError(
          res,
          400,
          'Erro de validação.',
          ERROR_CODES.VALIDATION_ERROR,
          formatZodIssues(error),
        );
        return;
      }
      next(error);
    }
  };
}
