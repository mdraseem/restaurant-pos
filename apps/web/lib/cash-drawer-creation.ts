export function shouldShowCashDrawerForm(input: {
  drawerCount: number;
  drawersLoading: boolean;
  creatingDrawer: boolean;
}): boolean {
  return input.creatingDrawer || (!input.drawersLoading && input.drawerCount === 0);
}

export function validateCashDrawerName(name: string): string | null {
  return name.trim() ? null : "Enter a drawer name";
}
