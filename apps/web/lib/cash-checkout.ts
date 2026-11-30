export interface CashCheckoutEligibility {
  workstationLoading: boolean;
  workstationAvailable: boolean;
  terminalBranchId: string | null;
  branchId: string | null;
  drawersLoading: boolean;
  drawersFailed: boolean;
  activeDrawerCount: number;
  selectedDrawerId: string;
  configuredDefaultDrawerId: string | null | undefined;
}

/**
 * The UI explanation for a disabled cash checkout. The server remains the
 * authority for all of these conditions at posting time.
 */
export function getCashPaymentIssue(input: CashCheckoutEligibility): string | null {
  if (input.workstationLoading) return "Checking the workstation session before taking cash.";
  if (!input.workstationAvailable) return "Activate this workstation before taking a cash payment.";
  if (!input.branchId || input.terminalBranchId !== input.branchId) {
    return "This workstation terminal is assigned to another branch.";
  }
  if (input.drawersLoading) return "Loading active cash drawers.";
  if (input.drawersFailed) return "Unable to load cash drawers. Try again before taking cash.";
  if (input.activeDrawerCount === 0) return "No active cash shift is available. Open a cash shift before taking cash.";
  if (!input.selectedDrawerId) {
    return input.configuredDefaultDrawerId
      ? "The terminal's default drawer has no open shift. Select an active branch drawer."
      : "This terminal has no default cash drawer. Select an active branch drawer.";
  }
  return null;
}
