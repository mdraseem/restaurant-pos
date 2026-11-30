CREATE TABLE "pos_terminal_sessions" (
  "id" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "pos_terminal_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_terminal_sessions_tokenHash_key" ON "pos_terminal_sessions"("tokenHash");
CREATE INDEX "pos_terminal_sessions_enrollmentId_revokedAt_idx" ON "pos_terminal_sessions"("enrollmentId", "revokedAt");
CREATE INDEX "pos_terminal_sessions_expiresAt_idx" ON "pos_terminal_sessions"("expiresAt");
ALTER TABLE "pos_terminal_sessions" ADD CONSTRAINT "pos_terminal_sessions_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "pos_terminal_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
