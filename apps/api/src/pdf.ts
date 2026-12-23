import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { formatINR } from '@ga/shared';
import type { BenchQrRecord } from './seed.js';

export async function generateQrPngBuffer(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: 'png',
    width: 600,
    margin: 2,
    color: { dark: '#0F5C43', light: '#FBF8F2' },
    errorCorrectionLevel: 'H',
  });
}

export async function generateBenchQrStandeesPdf(benches: BenchQrRecord[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 36, autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));

  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // 2 standees per A4 page (10 benches = 5 clean printable pages)
  for (let i = 0; i < benches.length; i += 2) {
    doc.addPage();
    const pair = benches.slice(i, i + 2);
    for (let j = 0; j < pair.length; j++) {
      const b = pair[j]!;
      const yTop = j === 0 ? 40 : 430;
      const boxX = 72;
      const boxW = 450;
      const boxH = 355;

      // Standee card background
      doc.roundedRect(boxX, yTop, boxW, boxH, 18).fillAndStroke('#FBF8F2', '#0F5C43');
      doc.lineWidth(2);

      // Top accent strip
      doc.roundedRect(boxX + 20, yTop + 18, boxW - 40, 46, 10).fill('#0F5C43');
      doc
        .fillColor('#FBF8F2')
        .font('Helvetica-Bold')
        .fontSize(20)
        .text('GLOBAL AMARAVATI', boxX + 20, yTop + 31, { width: boxW - 40, align: 'center' });

      // Bench badge
      doc
        .fillColor('#E8912D')
        .font('Helvetica-Bold')
        .fontSize(15)
        .text(`${b.label.toUpperCase()}  •  ${b.code}  •  INDOOR`, boxX, yTop + 78, {
          width: boxW,
          align: 'center',
        });

      // QR image
      const qrPng = await generateQrPngBuffer(b.url);
      doc.image(qrPng, boxX + (boxW - 180) / 2, yTop + 105, { width: 180, height: 180 });

      // Instructions
      doc
        .fillColor('#17201C')
        .font('Helvetica-Bold')
        .fontSize(13)
        .text('SCAN TO VIEW MENU & ORDER', boxX, yTop + 295, { width: boxW, align: 'center' });

      doc
        .fillColor('#4B5563')
        .font('Helvetica')
        .fontSize(10)
        .text('No app required  •  Pay after your meal  •  UPI / Cash / Card', boxX, yTop + 316, {
          width: boxW,
          align: 'center',
        });

      doc
        .fillColor('#6B7280')
        .font('Helvetica')
        .fontSize(7.5)
        .text(`Token URL: ${b.url}`, boxX + 18, yTop + 334, {
          width: boxW - 36,
          align: 'center',
        });
    }
  }

  doc.end();
  return done;
}

export interface LedgerPdfRow {
  invoiceNumber: string;
  tableLabel: string;
  status: string;
  paidMethod: string | null;
  totalPaise: number;
  issuedAt: string;
}

export async function generateLedgerPdf(
  title: string,
  rows: LedgerPdfRow[],
  summaryTotalPaise: number,
): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.fillColor('#0F5C43').font('Helvetica-Bold').fontSize(18).text('Global Amaravati');
  doc.fillColor('#17201C').font('Helvetica-Bold').fontSize(13).text(title);
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(10).fillColor('#4B5563').text(`Generated: ${new Date().toLocaleString('en-IN')}`);
  doc.moveDown(0.8);

  doc.font('Helvetica-Bold').fontSize(10).fillColor('#17201C');
  doc.text('Invoice No', 40, doc.y, { continued: true, width: 115 });
  doc.text('Bench', 155, doc.y, { continued: true, width: 70 });
  doc.text('Method', 225, doc.y, { continued: true, width: 95 });
  doc.text('Status', 320, doc.y, { continued: true, width: 85 });
  doc.text('Total', 405, doc.y, { width: 110, align: 'right' });
  doc.moveTo(40, doc.y + 4).lineTo(555, doc.y + 4).stroke('#D1D5DB');
  doc.moveDown(0.5);

  doc.font('Helvetica').fontSize(9.5);
  for (const r of rows) {
    const y = doc.y;
    doc.fillColor('#17201C').text(r.invoiceNumber, 40, y, { width: 115 });
    doc.text(r.tableLabel, 155, y, { width: 70 });
    doc.text(r.paidMethod ?? '-', 225, y, { width: 95 });
    doc.text(r.status, 320, y, { width: 85 });
    doc.text(formatINR(r.totalPaise, { alwaysShowPaise: true }), 405, y, { width: 110, align: 'right' });
    doc.moveDown(0.45);
  }

  doc.moveDown(0.6);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#0F5C43');
  doc.moveDown(0.4);
  doc
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#0F5C43')
    .text(`Total Settled: ${formatINR(summaryTotalPaise, { alwaysShowPaise: true })}`, { align: 'right' });

  doc.end();
  return done;
}

export interface InvoicePdfInput {
  brandName: string;
  legalName: string;
  address: string;
  phone?: string;
  gstin: string;
  fssaiNumber: string;
  invoiceNumber: string;
  tableLabel: string;
  sessionCode?: string | null;
  issuedAt: string;
  paidAt?: string | null;
  paidMethod?: string | null;
  status: string;
  taxMode: string;
  taxLabel: string;
  taxDeclaration?: string | null;
  cgstBps: number;
  sgstBps: number;
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  recipientMasked?: string | null;
  items: Array<{
    roundNumber: number;
    name: string;
    variant: string | null;
    qty: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
}

export async function generateTaxInvoicePdf(inv: InvoicePdfInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const GREEN = '#0F513F';
  const INK = '#18231F';
  const MUTED = '#66736D';
  const BORDER = '#E2E5DF';

  // Header band
  doc.roundedRect(48, 42, 499, 76, 12).fill(GREEN);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text(inv.brandName, 68, 58);
  doc.fillColor('#D8EAE2').font('Helvetica').fontSize(9).text(inv.legalName, 68, 82);
  doc.text(inv.address, 68, 95, { width: 320 });
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(inv.taxMode === 'COMPOSITION' ? 'BILL OF SUPPLY' : 'TAX INVOICE', 390, 58, {
      width: 138,
      align: 'right',
    });
  doc
    .fillColor('#D8EAE2')
    .font('Helvetica')
    .fontSize(9)
    .text(`#${inv.invoiceNumber}`, 390, 76, { width: 138, align: 'right' });
  doc.text(inv.status, 390, 90, { width: 138, align: 'right' });

  // Meta grid
  const metaY = 136;
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5);
  doc.text(`GSTIN: ${inv.gstin}   •   FSSAI: ${inv.fssaiNumber}`, 48, metaY);
  doc.text(
    `Date: ${new Date(inv.paidAt ?? inv.issuedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    310,
    metaY,
    { width: 237, align: 'right' },
  );

  doc.text(
    `Table: ${inv.tableLabel}${inv.sessionCode ? ` (${inv.sessionCode})` : ''}`,
    48,
    metaY + 15,
  );
  doc.text(
    `Payment: ${inv.paidMethod ?? 'Pending'}${inv.recipientMasked ? `   •   Recipient: ${inv.recipientMasked}` : ''}`,
    250,
    metaY + 15,
    { width: 297, align: 'right' },
  );

  // Table header
  let y = metaY + 42;
  doc.roundedRect(48, y, 499, 24, 6).fill('#F2F5F3');
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9);
  doc.text('ITEM', 58, y + 7, { width: 250 });
  doc.text('QTY', 310, y + 7, { width: 45, align: 'center' });
  doc.text('RATE', 360, y + 7, { width: 80, align: 'right' });
  doc.text('AMOUNT', 445, y + 7, { width: 92, align: 'right' });
  y += 32;

  doc.font('Helvetica').fontSize(9.5);
  for (const item of inv.items) {
    if (y > 700) {
      doc.addPage();
      y = 50;
    }
    const label = `${item.name}${item.variant ? ` (${item.variant})` : ''}  [R${item.roundNumber}]`;
    doc.fillColor(INK).text(label, 58, y, { width: 250 });
    doc.text(String(item.qty), 310, y, { width: 45, align: 'center' });
    doc.text(formatINR(item.unitPricePaise, { alwaysShowPaise: true }), 360, y, {
      width: 80,
      align: 'right',
    });
    doc.text(formatINR(item.lineTotalPaise, { alwaysShowPaise: true }), 445, y, {
      width: 92,
      align: 'right',
    });
    y += 18;
    doc.moveTo(54, y - 2).lineTo(542, y - 2).stroke('#EEF0EC');
  }

  // Totals box
  y += 14;
  const txX = 310;
  const txW = 237;
  doc.moveTo(txX, y).lineTo(txX + txW, y).stroke(BORDER);
  y += 10;

  const totalLine = (lbl: string, val: string, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11.5 : 9.5);
    doc.fillColor(bold ? GREEN : INK);
    doc.text(lbl, txX, y, { width: 130 });
    doc.text(val, txX + 130, y, { width: 107, align: 'right' });
    y += bold ? 22 : 16;
  };

  totalLine('Subtotal', formatINR(inv.subtotalPaise, { alwaysShowPaise: true }));
  if (inv.discountPaise > 0) {
    totalLine('Discount', `-${formatINR(inv.discountPaise, { alwaysShowPaise: true })}`);
  }
  if (inv.taxMode !== 'COMPOSITION') {
    totalLine(`CGST (${(inv.cgstBps / 100).toFixed(1)}%)`, formatINR(inv.cgstPaise, { alwaysShowPaise: true }));
    totalLine(`SGST (${(inv.sgstBps / 100).toFixed(1)}%)`, formatINR(inv.sgstPaise, { alwaysShowPaise: true }));
  }
  totalLine(
    'Round Off',
    `${inv.roundOffPaise >= 0 ? '+' : ''}${formatINR(inv.roundOffPaise, { alwaysShowPaise: true })}`,
  );
  doc.moveTo(txX, y).lineTo(txX + txW, y).stroke(GREEN);
  y += 8;
  totalLine('Grand Total', formatINR(inv.totalPaise, { alwaysShowPaise: true }), true);

  if (inv.taxDeclaration) {
    y += 8;
    doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(8.5).text(inv.taxDeclaration, 48, y, {
      width: 499,
      align: 'center',
    });
  }

  doc
    .fillColor(MUTED)
    .font('Helvetica')
    .fontSize(8.5)
    .text('No mandatory service charge added. Thank you for dining at Global Amaravati!', 48, 760, {
      width: 499,
      align: 'center',
    });

  doc.end();
  return done;
}
