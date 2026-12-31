/** Node-only ACP v1 client. Adapters run as the current OS user. */
export class AcpError extends Error {
  constructor(code: string | number, message: string);
  readonly code: string | number;
}
export type AcpMetadata = Record<string, unknown>;
export type AcpUpdate = {
  sessionId: string;
  update: { sessionUpdate: string } & AcpMetadata;
};
export type AcpPermission = {
  sessionId: string;
  toolCall: { toolCallId: string; title?: string } & AcpMetadata;
  options: Array<{
    optionId: string;
    name: string;
    kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
  }>;
};
export interface AcpOptions {
  command: string;
  args?: readonly string[];
  cwd: string;
  /** Replaces the environment inherited by the child. */
  env?: Record<string, string | undefined>;
  clientInfo?: { name: string; version: string; title?: string };
  onUpdate?: (event: AcpUpdate) => void | Promise<void>;
  /** Return an offered option ID, or undefined to cancel. */
  onPermission?: (request: AcpPermission, signal: AbortSignal) =>
    string | undefined | Promise<string | undefined>;
  onExit?: (error: AcpError) => void | Promise<void>;
  requestTimeoutMs?: number;
  promptTimeoutMs?: number;
  cancelTimeoutMs?: number;
  maxMessageBytes?: number;
}
export type AcpAgent = AcpMetadata & {
  protocolVersion: 1;
  agentCapabilities?: AcpMetadata & { loadSession?: boolean };
  authMethods?: Array<AcpMetadata & { id: string; name: string }>;
};
export class AcpClient {
  constructor(options: AcpOptions);
  readonly closed: boolean;
  readonly busy: boolean;
  readonly sessionId: string | undefined;
  initialize(): Promise<AcpAgent>;
  authenticate(methodId: string): Promise<AcpMetadata>;
  newSession(): Promise<AcpMetadata & { sessionId: string }>;
  loadSession(sessionId: string): Promise<AcpMetadata>;
  prompt(text: string): Promise<AcpMetadata & { stopReason: string }>;
  /** Request cancellation. The pending prompt settles separately. */
  cancel(): Promise<void>;
  close(): Promise<void>;
}
