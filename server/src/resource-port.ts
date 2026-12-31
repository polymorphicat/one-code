// Structural contracts for hosts of the Git readers and controllers.
// Implementations and authorization policy are supplied by the embedding app.
export type Json = string | number | boolean | null | Array<Json> | { [name: string]: Json };

type Keyed<T> = { key: string } & T;
type Versioned<T> = T & { version: number };
export type Check = Keyed<{ value: Json } | Versioned<{ value?: Json }> | { absent: true }>;
export type Write = Keyed<{ delete: true } | { value: Json }>;
export type StoredRecord = Versioned<Write>;

// A request ID is scoped to an operation. A retry preserves both the ID and
// the command, including checks on the inputs that authorized it.
export type RequestKey = {
  operation: string;
  requestId: string;
  scope: string;
};

export type Intent = {
  checks?: Array<Check>;
  command: Json;
  refs?: Array<BlobRef>;
};

export type Business = Intent & {
  events?: Array<{ data: Json; type: string }>;
  outbox?: Array<Pick<RequestKey, 'requestId' | 'operation'> & { command: Json; target: string }>;
  result?: Json;
  writes?: Array<Write>;
};

export type Receipt = RequestKey & {
  result: Json;
  versions: Array<Keyed<{ version: number }>>;
  cursor: Cursor;
  createdAt: string;
  commandDigest: string;
  inputDigest: string;
  digestVersion: 1;
  eventIds: Array<string>;
  outboxIds: Array<string>;
};

export type Cursor = { position: number; storeId: string; stream: string };
export type RecordCursor = { observer: string } & Cursor;
export type Snapshot = { records: Array<StoredRecord>; cursor: Cursor };
export type Batch = Snapshot & {
  cursor: RecordCursor;
  gap: boolean;
  kind: 'changes' | 'snapshot';
};

// Host-only operations. Never pass a business session to a controller.
export interface BusinessPort {
  readSnapshot(scope: string): Promise<Snapshot>;
  commit(change: Business & RequestKey): Promise<Receipt>;
  getReceipt(identity: RequestKey | (Intent & RequestKey)): Promise<Receipt | null>;
}

type Resource = { uid: string };
type Versions = { specVersion: number; statusVersion: number };
type Requested = Resource & Pick<RequestKey, 'requestId'>;
export type Declaration = Requested & { spec: Json; enabled?: boolean; expectedVersion: number };
export type Spec = Resource & { enabled: boolean; generation: number; spec: Json };
export type Guard = Requested & Versions;
export type Lease = Guard & { fence: number; inputVersion: number };
export type Selection = { inputVersion: number; resultId: string; generation: number };

type Pending = { reason: string; phase: 'Failed' | 'Waiting' };
type Running = { phase: 'Running'; expiresAt: number; holder: string };
type Ready = { phase: 'Ready'; resultId: string };
export type Status = Resource & Pick<Lease, 'inputVersion' | 'fence'> & {
  inputDigest: string;
  observedGeneration: number;
} & (Pending | Running | Ready);
export type View = Versions & { status: Status | null; spec: Spec | null };

// Identifiers refer to immutable material, even when the source ref moves.
export type BlobRef = { size: number; digest: string };
export type Part = { blocks: Array<BlobRef>; name: string } & BlobRef;
export type Manifest = { id: string; parts: Array<Part>; metadata: Json };
export type Published = {
  input: Json;
  manifest: Manifest;
  spec: Spec;
  status: Status;
};
export type Finish = Lease & (Pending | {
  manifest: Manifest;
  phase: 'Ready';
  verifiedInput: Json;
});

type Field = 'status' | 'spec';
type WatchOptions = { after?: RecordCursor; pollMs?: number; signal: AbortSignal };
export interface Reader {
  list(field: Field): Promise<Batch>;
  watch(field: Field, options: WatchOptions): AsyncGenerator<Batch, void>;
  lookup(uid: string): Promise<View>;
  getResult(uid: string, resultId: string): Promise<Published | null>;
  readBlock(uid: string, resultId: string, part: string, index: number): Promise<Uint8Array>;
  readyChecks(uid: string, selection: Selection): Promise<Array<Check>>;
}

export interface Owner extends Reader {
  readonly role: 'owner';
  remove(uid: string, expectedVersion: number, requestId: string): Promise<Receipt>;
  applySpec(change: Declaration, effects?: Business): Promise<Receipt>;
}

type Timed<T> = T & { ttlMs: number };
export interface Controller extends Reader {
  readonly role: 'controller';
  claim(start: Timed<Guard> & { input: Json }): Promise<Receipt>;
  renew(current: Timed<Lease>): Promise<Receipt>;
  finish(outcome: Finish): Promise<Receipt>;
  putBlock(uid: string, data: Uint8Array): Promise<BlobRef>;
}
