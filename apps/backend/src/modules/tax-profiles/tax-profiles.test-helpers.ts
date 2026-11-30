import type { TaxProfileCreateDto } from '@nodedr-restaurant/types';
import { profilePayloadHash, TaxProfilesService } from './tax-profiles.service';

type Intent = {
  branchId: string;
  operationId: string;
  initiatedByUserId: string;
  status: string;
  payload: TaxProfileCreateDto;
  payloadHash: string;
  [field: string]: unknown;
};

type IntentKey = { branchId_operationId: { branchId: string; operationId: string } };

/**
 * In-memory stand-in for the `financialProfileCreationIntent` Prisma delegate,
 * for specs that exercise `createAndActivate` / `activate` directly.
 */
export function createIntentStore() {
  const intents = new Map<string, Intent>();
  const key = (branchId: string, operationId: string) => `${branchId}:${operationId}`;
  const get = ({ branchId_operationId: k }: IntentKey) => intents.get(key(k.branchId, k.operationId));

  const delegate = {
    findUnique: jest.fn(({ where }: { where: IntentKey }) => Promise.resolve(get(where) ?? null)),
    findFirst: jest.fn(({ where }: { where: Partial<Intent> }) =>
      Promise.resolve(
        [...intents.values()].find((intent) =>
          Object.entries(where).every(([field, value]) => intent[field] === value),
        ) ?? null,
      ),
    ),
    update: jest.fn(({ where, data }: { where: IntentKey; data: Partial<Intent> }) => {
      const intent = get(where);
      if (!intent) throw new Error('missing intent');
      Object.assign(intent, data);
      return Promise.resolve({ ...intent });
    }),
  };

  /** Records `dto` as already prepared by `userId`, as `prepareIntent` would. */
  function seed(branchId: string, userId: string, dto: TaxProfileCreateDto) {
    if (intents.has(key(branchId, dto.operationId))) return;
    intents.set(key(branchId, dto.operationId), {
      branchId,
      operationId: dto.operationId,
      initiatedByUserId: userId,
      status: 'PREPARED',
      payload: dto,
      payloadHash: profilePayloadHash(dto),
    });
  }

  return { intents, delegate, seed };
}

/**
 * Makes every `createAndActivate` call behave as if the same user had prepared
 * that exact request first, so specs can focus on the commit step's guards.
 */
export function autoPrepareIntents(
  service: TaxProfilesService,
  store: ReturnType<typeof createIntentStore>,
) {
  const original = service.createAndActivate.bind(service);
  service.createAndActivate = (branchId, userId, dto) => {
    store.seed(branchId, userId, dto);
    return original(branchId, userId, dto);
  };
  return service;
}
