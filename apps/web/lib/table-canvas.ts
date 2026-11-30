export interface TableCanvasItem {
  posX: number;
  posY: number;
  width: number;
  height: number;
}

export interface TableCanvasFrame {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
}

export const TABLE_ACTION_MENU_POSITIONING = {
  align: "start",
  collisionAvoidance: { side: "flip", align: "shift", fallbackAxisSide: "none" },
  collisionPadding: 12,
  positionMethod: "fixed",
  side: "bottom",
} as const;

export const TABLE_ACTION_MENU_CLASS_NAME =
  "w-64 max-w-[calc(100vw-1.5rem)] [&_[data-slot=dropdown-menu-item]]:min-h-11 [&_[data-slot=dropdown-menu-item]]:whitespace-nowrap [&_[data-slot=dropdown-menu-item]]:px-3";

const MIN_CANVAS_WIDTH = 400;
const MIN_CANVAS_HEIGHT = 320;
const TABLE_CANVAS_MARGIN = 40;
const MAX_READ_ONLY_SCALE = 1.35;

export interface TableCanvasViewport {
  canvasLeft: number;
  height: number;
  scale: number;
  width: number;
}

/**
 * Provides a non-persistent viewport offset for legacy layouts that contain
 * negative coordinates. Stored table geometry remains in its original space.
 */
export function getTableCanvasFrame(tables: readonly TableCanvasItem[]): TableCanvasFrame {
  if (tables.length === 0) {
    return { width: MIN_CANVAS_WIDTH, height: MIN_CANVAS_HEIGHT, offsetX: 0, offsetY: 0 };
  }

  const minX = Math.min(...tables.map((table) => table.posX));
  const minY = Math.min(...tables.map((table) => table.posY));
  const maxX = Math.max(...tables.map((table) => table.posX + table.width));
  const maxY = Math.max(...tables.map((table) => table.posY + table.height));
  const offsetX = TABLE_CANVAS_MARGIN - minX;
  const offsetY = TABLE_CANVAS_MARGIN - minY;

  return {
    width: Math.max(MIN_CANVAS_WIDTH, maxX - minX + TABLE_CANVAS_MARGIN * 2),
    height: Math.max(MIN_CANVAS_HEIGHT, maxY - minY + TABLE_CANVAS_MARGIN * 2),
    offsetX,
    offsetY,
  };
}

export function getTableCanvasFitScale(canvasWidth: number, availableWidth: number, editMode: boolean) {
  if (editMode || availableWidth <= 0) return 1;
  return Math.min(availableWidth / canvasWidth, MAX_READ_ONLY_SCALE);
}

export function getTableCanvasViewport(
  frame: Pick<TableCanvasFrame, "width" | "height">,
  availableWidth: number,
  editMode: boolean,
): TableCanvasViewport {
  const scale = getTableCanvasFitScale(frame.width, availableWidth, editMode);
  const scaledWidth = frame.width * scale;
  const viewportWidth = availableWidth > 0 ? Math.max(availableWidth, scaledWidth) : scaledWidth;

  return {
    canvasLeft: Math.max(0, (viewportWidth - scaledWidth) / 2),
    height: frame.height * scale,
    scale,
    width: viewportWidth,
  };
}

export function getManagedTableId(tables: readonly { id: string }[], requestedTableId: string | null) {
  return requestedTableId && tables.some((table) => table.id === requestedTableId) ? requestedTableId : null;
}
