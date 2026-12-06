export class DomainError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false) {
    super(message);
  }
}
