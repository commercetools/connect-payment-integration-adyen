/**
 * Raised when a flow cannot start Adyen Web.
 */
export class AdyenInitError extends Error {
  sessionId?: string;

  constructor(message: string, sessionId?: string) {
    super(message);
    this.name = "AdyenInitError";
    this.sessionId = sessionId;
  }
}
