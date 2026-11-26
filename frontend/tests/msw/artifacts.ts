import type { Job, JobCreate } from '@/types/api';
export function makeFiles(job: Job, input: JobCreate, version = 1) {
  const points = job.points ?? [];
  const csv = (rows: unknown[][]) =>
    '\uFEFF' +
    rows
      .map((r) =>
        r
          .map(
            (v) =>
              '"' +
              String(v ?? '')
                .replace(/^[=+\-@\t\r]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(','),
      )
      .join('\r\n');
  const text = [
    'AutoBridge / integration guide',
    `Job: ${job.jobId}`,
    `Version: ${version}`,
    `Target BMS: ${input.targetBms}`,
    ...points.map((p) => `${p.pointId}: ${p.source.address} / ${p.transform.expr} / ${p.unit}`),
    'Verify word order, Giga multiplier and CT/PT ratio at the site.',
  ];
  const stream =
    'BT /F1 10 Tf 40 800 Td 16 TL ' +
    text
      .map(
        (v, i) =>
          (i ? 'T* ' : '') +
          '(' +
          v.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, '\\$&') +
          ') Tj',
      )
      .join('\n') +
    ' ET';
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ].forEach((v, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${v}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf +=
    `xref\n0 6\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return [
    {
      name: 'profile.json',
      mime: 'application/json',
      data: JSON.stringify(
        {
          demo: true,
          version,
          device: input.device,
          connection: input.connection,
          points,
          siteChecks: ['SWAP 실제 설정', 'Giga 곱셈값', 'CT/PT 비율'],
        },
        null,
        2,
      ),
    },
    {
      name: 'points.csv',
      mime: 'text/csv;charset=utf-8',
      data: csv([
        ['pointId', 'labelKo', 'register', 'address', 'unit', 'expr'],
        ...points.map((p) => [
          p.pointId,
          p.labelKo,
          p.source.register,
          p.source.address,
          p.unit,
          p.transform.expr,
        ]),
      ]),
    },
    {
      name: 'bacnet_objects.csv',
      mime: 'text/csv;charset=utf-8',
      data: csv([
        ['objectType', 'instance', 'pointId', 'units'],
        ...points.map((p) => [
          p.bacnet?.objectType,
          p.bacnet?.instance,
          p.pointId,
          p.bacnet?.units,
        ]),
      ]),
    },
    {
      name: `연동설정서_${(job.device?.name ?? 'device').replace(/[<>:"/\\|?*]/g, '_')}.pdf`,
      mime: 'application/pdf',
      data: new TextEncoder().encode(pdf),
    },
  ];
}
