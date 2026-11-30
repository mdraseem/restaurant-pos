-- Additive floor-planner persistence only. No existing Floor or Table column
-- is altered, no row is deleted, and no table geometry is transformed.
CREATE TYPE "FloorLayoutCoordinateMode" AS ENUM ('LEGACY_LOGICAL', 'CALIBRATED');

CREATE TABLE "floor_layouts" (
    "id" TEXT NOT NULL,
    "floorId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "coordinateMode" "FloorLayoutCoordinateMode" NOT NULL DEFAULT 'LEGACY_LOGICAL',
    "document" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "floor_layouts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "floor_layout_revisions" (
    "id" TEXT NOT NULL,
    "floorLayoutId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "tableGeometrySnapshot" JSONB NOT NULL,
    "changeSummary" JSONB,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floor_layout_revisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "floor_layouts_floorId_key" ON "floor_layouts"("floorId");
CREATE UNIQUE INDEX "floor_layout_revisions_floorLayoutId_revision_key" ON "floor_layout_revisions"("floorLayoutId", "revision");
CREATE INDEX "floor_layout_revisions_floorLayoutId_createdAt_idx" ON "floor_layout_revisions"("floorLayoutId", "createdAt");

ALTER TABLE "floor_layouts" ADD CONSTRAINT "floor_layouts_floorId_fkey" FOREIGN KEY ("floorId") REFERENCES "floors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "floor_layout_revisions" ADD CONSTRAINT "floor_layout_revisions_floorLayoutId_fkey" FOREIGN KEY ("floorLayoutId") REFERENCES "floor_layouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
