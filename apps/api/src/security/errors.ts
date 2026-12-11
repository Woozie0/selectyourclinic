import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class ProblemError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly title: string,
    public readonly detail: string,
    public readonly code: string,
    public readonly type = "about:blank",
  ) {
    super(detail);
    this.name = "ProblemError";
  }
}

export class BadRequestError extends ProblemError {
  constructor(detail: string, code = "BAD_REQUEST") {
    super(400, "Bad Request", detail, code);
  }
}

export class UnauthorizedError extends ProblemError {
  constructor(detail = "Authentication required", code = "UNAUTHORIZED") {
    super(401, "Unauthorized", detail, code);
  }
}

export class ForbiddenError extends ProblemError {
  constructor(detail = "Access denied", code = "FORBIDDEN") {
    super(403, "Forbidden", detail, code);
  }
}

export class NotFoundError extends ProblemError {
  constructor(detail = "Resource not found", code = "NOT_FOUND") {
    super(404, "Not Found", detail, code);
  }
}

export class ConflictError extends ProblemError {
  constructor(detail: string, code = "CONFLICT") {
    super(409, "Conflict", detail, code);
  }
}

export class PaymentRequiredError extends ProblemError {
  constructor(
    detail = "Insufficient B2B credits",
    code = "INSUFFICIENT_CREDITS",
  ) {
    super(402, "Payment Required", detail, code);
  }
}

export class UnprocessableEntityError extends ProblemError {
  constructor(
    detail = "Unprocessable payload",
    code = "UNPROCESSABLE_ENTITY",
  ) {
    super(422, "Unprocessable Entity", detail, code);
  }
}

export class TooManyRequestsError extends ProblemError {
  constructor(
    detail = "Too many requests, please retry later",
    code = "RATE_LIMIT_EXCEEDED",
  ) {
    super(429, "Too Many Requests", detail, code);
  }
}

export function problemErrorHandler(
  error: FastifyError | ProblemError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof ProblemError) {
    return reply
      .code(error.statusCode)
      .type("application/problem+json")
      .send({
        type: error.type,
        title: error.title,
        status: error.statusCode,
        detail: error.detail,
        code: error.code,
        instance: request.url,
      });
  }

  // Fastify Zod validation error
  const maybeValidation = error as FastifyError;
  if (
    error instanceof ZodError ||
    maybeValidation.code === "FST_ERR_VALIDATION"
  ) {
    return reply
      .code(400)
      .type("application/problem+json")
      .send({
        type: "about:blank",
        title: "Validation Error",
        status: 400,
        detail: "Request validation failed",
        code: "VALIDATION_ERROR",
        instance: request.url,
      });
  }

  if (maybeValidation.statusCode && maybeValidation.statusCode < 500) {
    return reply
      .code(maybeValidation.statusCode)
      .type("application/problem+json")
      .send({
        type: "about:blank",
        title: "Request Error",
        status: maybeValidation.statusCode,
        detail: maybeValidation.message,
        code: maybeValidation.code ?? "REQUEST_ERROR",
        instance: request.url,
      });
  }

  request.log.error({ err: error }, "Unhandled internal server error");

  return reply
    .code(500)
    .type("application/problem+json")
    .send({
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "An unexpected error occurred",
      code: "INTERNAL_ERROR",
      instance: request.url,
    });
}
