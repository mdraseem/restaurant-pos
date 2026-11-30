import type { TaxProfileCreateDto } from "@nodedr-restaurant/types";

export type ProfileOperation = Readonly<{
  branchId: string;
  dto: Readonly<TaxProfileCreateDto>;
}>;

export type ProfileOperationNotice = Readonly<{
  kind: "uncertain" | "rejected" | "revision-conflict" | "operation-conflict" | "refreshing" | "refresh-failed" | "refresh-required";
  message: string;
  refreshFailed?: boolean;
  refreshPending?: boolean;
}>;

export type ProfileFailureKind = "revision-conflict" | "operation-conflict" | "definitive" | "ambiguous";

export function classifyProfileFailure(status: number | undefined, code?: string): ProfileFailureKind {
  if (code === "FINANCIAL_PROFILE_REVISION_CONFLICT") return "revision-conflict";
  if (code === "FINANCIAL_PROFILE_OPERATION_CONFLICT") return "operation-conflict";
  if (status !== undefined && [400, 401, 403, 404, 422].includes(status)) return "definitive";
  return "ambiguous";
}

export function isReviewedRevisionStale(reviewedRevision: number, currentRevision: number): boolean {
  return reviewedRevision !== currentRevision;
}

// Owned by the mounted Settings page; never shared across users or reloads.
export class FinancialProfileOperations {
  private readonly requests = new Map<string, ProfileOperation>();
  private readonly pending = new Set<string>();
  private readonly notices = new Map<string, ProfileOperationNotice>();

  get(branchId: string): ProfileOperation | undefined {
    return this.requests.get(branchId);
  }

  isPending(branchId: string): boolean {
    return this.pending.has(branchId);
  }

  getNotice(branchId: string): ProfileOperationNotice | undefined {
    return this.notices.get(branchId);
  }

  setNotice(branchId: string, notice: ProfileOperationNotice): void {
    this.notices.set(branchId, Object.freeze(notice));
  }

  clearNotice(branchId: string): void {
    this.notices.delete(branchId);
  }

  begin(branchId: string, create: () => TaxProfileCreateDto): ProfileOperation | undefined {
    if (this.pending.has(branchId)) return undefined;
    this.pending.add(branchId);
    try {
      const stored = this.requests.get(branchId);
      if (stored && !this.notices.has(branchId)) {
        this.pending.delete(branchId);
        return undefined;
      }
      const operation = stored ?? Object.freeze({ branchId, dto: Object.freeze({ ...create() }) });
      this.requests.set(branchId, operation);
      this.notices.delete(branchId);
      return operation;
    } catch (error) {
      this.pending.delete(branchId);
      throw error;
    }
  }

  finish(operation: ProfileOperation, resolved: boolean): void {
    if (this.requests.get(operation.branchId) !== operation) return;
    if (resolved) this.requests.delete(operation.branchId);
    this.pending.delete(operation.branchId);
  }
}
