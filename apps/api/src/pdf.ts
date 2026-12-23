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
