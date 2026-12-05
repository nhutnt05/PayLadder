// One error envelope for the whole API: { error: { code, message, issues? } }.
import { InvalidTransitionError, MoneyError } from "@payladder/core";
import { Prisma } from "@prisma/client";
import type { FastifyError, FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { ValidationError } from "./validation.js";

export class HttpError extends Error {
  override name = "HttpError";
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, "not_found", `${what} not found`);
export const conflict = (message: string) => new HttpError(409, "conflict", message);

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "validation_error",
          message: "request failed validation",
          issues: err.issues.map((i) => ({ path: i.path.map(String), message: i.message })),
        },
      });
    }
    if (err instanceof ValidationError || err instanceof MoneyError) {
      const path = err instanceof ValidationError ? err.path.map(String) : [];
      return reply.code(400).send({ error: { code: "validation_error", message: err.message, issues: [{ path, message: err.message }] } });
    }
    if (err instanceof InvalidTransitionError) {
      return reply.code(409).send({ error: { code: "invalid_transition", message: err.message } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return reply.code(409).send({ error: { code: "conflict", message: "a record with the same unique value already exists" } });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      return reply.code(404).send({ error: { code: "not_found", message: "record not found" } });
    }
    // Fastify's own 4xx (bad JSON, unsupported media type, body too large).
    const status = (err as FastifyError).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: (err as FastifyError).code ?? "bad_request", message: err.message } });
    }
    request.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: { code: "internal", message: "internal error" } });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: { code: "not_found", message: `no route ${request.method} ${request.url.split("?")[0]}` } }),
  );
}
