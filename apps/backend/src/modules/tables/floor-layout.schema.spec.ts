import { floorLayoutDocumentSchema } from '@nodedr-restaurant/types';

const validDocument = {
  schemaVersion: 1 as const,
  canvas: { minX: -100, minY: -100, width: 800, height: 600, gridSize: 20 as const },
  calibration: { status: 'UNSET' as const, logicalUnitsPerMetre: null, source: 'LEGACY_UNVERIFIED' as const, measuredAt: null },
  objects: [{ id: 'wall_1', kind: 'WALL' as const, start: { x: 0, y: 0 }, end: { x: 400, y: 0 }, thickness: 12, height: 260, material: 'PAINT' as const }],
};

const opening = (overrides = {}) => ({ id: 'door_1', kind: 'OPENING' as const, openingType: 'DOOR' as const, wallId: 'wall_1', offset: 50, width: 90, swing: 'LEFT' as const, ...overrides });

describe('floor layout document schema', () => {
  it('accepts legacy logical coordinates without modifying them', () => {
    const parsed = floorLayoutDocumentSchema.parse(validDocument);
    expect(parsed.canvas.minX).toBe(-100);
    expect(parsed.calibration.status).toBe('UNSET');
  });

  it('rejects orphaned openings and uncalibrated metric claims', () => {
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [{ id: 'door_1', kind: 'OPENING', openingType: 'DOOR', wallId: 'missing', offset: 0, width: 90, swing: 'LEFT' }] })).toThrow();
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, calibration: { ...validDocument.calibration, status: 'CALIBRATED', logicalUnitsPerMetre: null } })).toThrow();
  });

  it('accepts a bounded opening and rejects wall-boundary, overlap, degenerate and missing-wall geometry', () => {
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [...validDocument.objects, opening()] })).not.toThrow();
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [...validDocument.objects, opening({ offset: 350, width: 80 })] })).toThrow('beyond');
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [...validDocument.objects, opening(), opening({ id: 'window_1', openingType: 'WINDOW', offset: 100, width: 80, swing: 'NONE' })] })).toThrow('overlap');
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [{ ...validDocument.objects[0], end: { x: 0, y: 0 } }, opening()] })).toThrow('zero-length');
    expect(() => floorLayoutDocumentSchema.parse({ ...validDocument, objects: [...validDocument.objects, opening({ wallId: 'missing' })] })).toThrow('refer');
  });
});
