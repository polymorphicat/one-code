import { randomUUID } from 'node:crypto';
import { errorCode, fail, object } from './model.js';
import type { Controller, Guard, Json, Lease, Manifest, Receipt } from './resource-port.js';

const lost = ['LEASE_EXPIRED', 'LEASE_LOST', 'LEASE_HELD', 'VERSION_CONFLICT', 'FORBIDDEN',
  'IDEMPOTENCY_CONFLICT', 'ALREADY_READY', 'INPUT_CHANGED'];
const transient = ['ACK_LOST', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'];

// A retry after an ambiguous transport failure must use the very same
// operation, request ID and preconditions, including the old status version.
async function send(action: () => Promise<Receipt>) {
  try { return await action(); }
  catch (error) {
    if (!transient.includes(errorCode(error))) throw error;
    return action();
  }
}

function running(receipt: Receipt, request: Guard): Omit<Lease, 'requestId'> {
  const data = receipt.result;
  if (!object(data) || !object(data.status) || data.status.uid !== request.uid ||
      data.status.phase !== 'Running' || typeof data.statusVersion !== 'number' ||
      typeof data.status.fence !== 'number' || typeof data.status.inputVersion !== 'number')
    fail('INVALID_RECEIPT');
  return { uid: request.uid, specVersion: request.specVersion, statusVersion: data.statusVersion,
    inputVersion: data.status.inputVersion, fence: data.status.fence };
}

export type Outcome = { phase: 'Ready'; manifest: Manifest; verifiedInput: Json } |
  { phase: 'Waiting' | 'Failed'; reason: string };

export async function withLease(
  port: Controller, guard: Omit<Guard, 'requestId'>, input: Json, ttlMs: number,
  signal: AbortSignal, action: (signal: AbortSignal) => Promise<Outcome>,
) {
  signal.throwIfAborted();
  const claim = { ...guard, input, ttlMs, requestId: randomUUID() };
  let lease = running(await send(() => port.claim(claim)), claim);
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  let timer: NodeJS.Timeout;
  let inflight: Promise<void> | undefined;
  let closing = false;
  function schedule() {
    timer = setTimeout(() => {
      const req = { ...lease, ttlMs, requestId: randomUUID() };
      inflight = send(() => port.renew(req)).then(receipt => {
        const next = running(receipt, req);
        if (next.fence !== lease.fence || next.inputVersion !== lease.inputVersion)
          fail('LEASE_LOST');
        lease = next;
        if (!closing && !active.aborted) schedule();
      }).catch(error => stop.abort(error));
    }, Math.max(1, Math.floor(ttlMs / 3)));
  }
  let outcome: Outcome;
  schedule();
  try {
    active.throwIfAborted();
    outcome = await action(active);
  } catch (error) {
    active.throwIfAborted();
    const code = errorCode(error);
    if (lost.includes(code)) throw error;
    outcome = { phase: 'Failed', reason: code };
  } finally {
    closing = true;
    clearTimeout(timer!);
    await inflight;
  }
  // No renew may be in flight when we use the final statusVersion.
  active.throwIfAborted();
  const request = { ...lease, ...outcome, requestId: randomUUID() };
  try {
    await send(() => port.finish(request));
  } catch (error) {
    const reason = errorCode(error);
    if (outcome.phase !== 'Ready' ||
        !['MISSING_CONTENT', 'CORRUPT_CONTENT', 'INPUT_CHANGED'].includes(reason)) throw error;
    // A rejected manifest did not advance statusVersion. Do not leave the
    // resource Running until lease expiry after a definitive rejection.
    active.throwIfAborted();
    outcome = { phase: 'Failed', reason };
    const failed = { ...lease, ...outcome, requestId: randomUUID() };
    await send(() => port.finish(failed));
  }
  return outcome;
}
