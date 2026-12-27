import { buildReceiptHtml } from './receipt.html';

const base = {
  restaurantName: 'Bar',
  branch: {
    name: 'Centro',
    address: null,
    phone: null,
  },
  financial: {
    currency: 'EUR',
    locale: 'en-GB',
    timezone: 'UTC',
    taxRegime: 'ES_IVA' as const,
    taxMode: 'INCLUSIVE' as const,
    taxLabel: null,
    taxIdentifier: 'B12345678',
  },
  order: {
    orderNumber: '1',
    type: 'TAKEAWAY',
    createdAt: new Date('2026-10-18T10:00:00Z'),
    table: null,
    customer: null,
    subtotal: 11,
    discountAmount: 0,
    taxAmount: 1,
    tipAmount: 0,
    loyaltyPointsRedeemed: 0,
    loyaltyDiscountAmount: 0,
    totalAmount: 11,
    items: [
      {
        nameSnapshot: 'Paella',
        quantity: 1,
        unitPriceSnapshot: 11,
        lineTotal: 11,
        taxRateSnapshot: 10,
        modifiers: [],
      },
    ],
    payments: [{ method: 'CARD', amount: 11 }],
  },
};
const verifactu = {
  url: 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B12345678&numserie=T1-000001&fecha=18-10-2026&importe=11.00',
  heading: 'QR tributario:',
  legend: 'Factura verificable en la sede electrónica de la AEAT',
  short: 'VERI*FACTU',
  invoiceNumber: 'T1-000001',
};

describe('receipt HTML with VERI*FACTU', () => {
  it('draws an inline 35 mm QR with the legends on a paid receipt', () => {
    const html = buildReceiptHtml({
      ...base,
      order: { ...base.order, verifactu },
    });
    expect(html).toContain('Factura simplificada T1-000001');
    expect(html).toContain('QR tributario:');
    expect(html).toContain('<svg');
    expect(html).toContain('width="35mm"');
    expect(html).toContain('VERI*FACTU');
  });
  it('omits it without an invoice and on a provisional bill', () => {
    expect(buildReceiptHtml(base)).not.toContain('QR tributario');
    expect(
      buildReceiptHtml({
        ...base,
        order: { ...base.order, verifactu, isProvisional: true },
      }),
    ).not.toContain('QR tributario');
  });
});

describe('receipt HTML financial context', () => {
  it('renders saved Australian GST context without CGST/SGST or legacy India fields', () => {
    const html = buildReceiptHtml({
      ...base,
      financial: {
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Melbourne',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
        taxIdentifier: '51824753556',
        taxLabel: null,
      },
      order: {
        ...base.order,
        subtotal: 11,
        taxAmount: 1,
        totalAmount: 11,
        items: [{ ...base.order.items[0], taxRateSnapshot: 10 }],
      },
    });

    expect(html).toContain('A$11.00');
    expect(html).toContain('GST (incl.)');
    expect(html).toContain('ABN: 51824753556');
    expect(html).not.toContain('CGST');
    expect(html).not.toContain('SGST');
  });

  it('preserves saved Indian GST presentation despite later branch changes', () => {
    const html = buildReceiptHtml({
      ...base,
      financial: {
        currency: 'INR',
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        taxRegime: 'INDIA_GST',
        taxMode: 'INCLUSIVE',
        taxIdentifier: '27ABCDE1234F1Z5',
        taxLabel: null,
      },
      order: { ...base.order, subtotal: 118, taxAmount: 18, totalAmount: 118 },
    });

    expect(html).toContain('₹118.00');
    expect(html).toContain('GSTIN: 27ABCDE1234F1Z5');
    expect(html).toContain('CGST (incl.)');
    expect(html).toContain('SGST (incl.)');
  });

  it('uses persisted totals for mixed taxable and GST-free items without recalculation', () => {
    const html = buildReceiptHtml({
      ...base,
      financial: {
        currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Melbourne',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', taxIdentifier: null, taxLabel: null,
      },
      order: {
        ...base.order,
        subtotal: 21,
        taxAmount: 1,
        totalAmount: 21,
        items: [
          { ...base.order.items[0], nameSnapshot: 'Taxable', unitPriceSnapshot: 11, lineTotal: 11, taxRateSnapshot: 10 },
          { ...base.order.items[0], nameSnapshot: 'GST-free', unitPriceSnapshot: 10, lineTotal: 10, taxRateSnapshot: 0 },
        ],
      },
    });

    expect(html).toContain('GST @ 10%');
    expect(html).not.toContain('GST @ 0%');
    expect(html).toContain('A$21.00');
    expect(html).toContain('A$1.00');
  });

  it('retains legacy CUSTOM label compatibility when supplied', () => {
    const html = buildReceiptHtml({
      ...base,
      financial: {
        ...base.financial,
        taxRegime: 'CUSTOM',
        taxLabel: 'Service Tax',
        taxIdentifier: 'CUSTOM-1',
      },
    });

    expect(html).toContain('Service Tax (incl.)');
    expect(html).toContain('Tax ID: CUSTOM-1');
  });

  it('labels branch tax settings by country when there is no profile', () => {
    const receipt = (country: string, taxIdentifier: string) =>
      buildReceiptHtml({
        ...base,
        financial: {
          ...base.financial,
          country,
          taxRegime: 'CUSTOM',
          taxLabel: null,
          taxIdentifier,
        },
      });

    expect(receipt('AU', '51 824 753 556')).toContain('ABN: 51 824 753 556');
    expect(receipt('AU', '51 824 753 556')).toContain('GST (incl.)');
    expect(receipt('AU', '004 085 616')).toContain('ACN: 004 085 616');
    expect(receipt('ZA', '4123456789')).toContain('VAT (incl.)');
  });
});
