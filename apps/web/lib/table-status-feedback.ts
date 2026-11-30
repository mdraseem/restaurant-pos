export function getTableStatusUpdateErrorMessage(error: unknown) {
  return error instanceof Error && typeof (error as { status?: unknown }).status === "number"
    ? error.message
    : "Could not update table status";
}
