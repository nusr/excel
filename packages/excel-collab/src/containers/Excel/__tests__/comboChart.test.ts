import { Chart, registerables } from 'chart.js';
Chart.register(...registerables);

/** Minimal chart XML that Excelize would write for a 3-series column chart. */
function makePlainChartXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
         xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:plotArea>
    <c:barChart>
      <c:ser><c:idx val="0"/><c:tx><c:v>A</c:v></c:tx></c:ser>
      <c:ser><c:idx val="1"/><c:tx><c:v>B</c:v></c:tx></c:ser>
      <c:ser><c:idx val="2"/><c:tx><c:v>C</c:v></c:tx></c:ser>
      <c:axId val="1"/>
      <c:axId val="2"/>
    </c:barChart>
    <c:catAx><c:axId val="1"/></c:catAx>
    <c:valAx><c:axId val="2"/></c:valAx>
  </c:plotArea>
</c:chart>`;
}

/** Same chart but Series 2 is a line. */
function makeMixedChartXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
         xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:plotArea>
    <c:barChart>
      <c:ser><c:idx val="0"/><c:tx><c:v>A</c:v></c:tx></c:ser>
      <c:ser><c:idx val="2"/><c:tx><c:v>C</c:v></c:tx></c:ser>
      <c:axId val="1"/>
      <c:axId val="2"/>
    </c:barChart>
    <c:lineChart>
      <c:ser><c:idx val="1"/><c:tx><c:v>B</c:v></c:tx></c:ser>
      <c:axId val="1"/>
      <c:axId val="2"/>
    </c:lineChart>
    <c:catAx><c:axId val="1"/></c:catAx>
    <c:valAx><c:axId val="2"/></c:valAx>
  </c:plotArea>
</c:chart>`;
}

/** Run injectMixedChartTypes manually against a zip containing the chart. */
function zipChart(xml: string): Uint8Array {
  // Build a minimal zip using fflate so we don't need to construct a real workbook.
  const { zipSync } = require('fflate');
  return zipSync({ 'xl/charts/chart1.xml': new TextEncoder().encode(xml) });
}

function unzipChart(data: Uint8Array): string {
  const { unzipSync } = require('fflate');
  const files = unzipSync(data);
  return new TextDecoder().decode(files['xl/charts/chart1.xml']);
}

describe('combo chart rendering', () => {
  test('Chart.js mixed dataset types render correctly', () => {
    const datasets: any[] = [
      { type: 'bar', label: 'A', data: [1, 2, 3], backgroundColor: '#ff0000' },
      {
        type: 'line',
        label: 'B',
        data: [4, 5, 6],
        backgroundColor: '#00ff00',
        borderColor: '#00ff00',
      },
    ];
    // Smoke test Chart.js accepts mixed types on datasets.
    expect(() => {
      const canvas = document.createElement('canvas');
      new Chart(canvas as any, {
        type: 'bar', // root controller
        data: { labels: ['x', 'y', 'z'], datasets },
        options: { responsive: false, animation: false },
      });
    }).not.toThrow();
  });
});

describe('injectMixedChartTypes round-trip', () => {
  test('no-op when seriesTypes is undefined', async () => {
    const { injectMixedChartTypes } = await import('../sheetXml');
    const plain = makePlainChartXml();
    const out = injectMixedChartTypes(zipChart(plain), [{ primaryType: 'bar' }]);
    expect(unzipChart(out)).toBe(plain);
  });

  test('no-op when every series maps to the same type', async () => {
    const { injectMixedChartTypes } = await import('../sheetXml');
    const plain = makePlainChartXml();
    const out = injectMixedChartTypes(zipChart(plain), [
      {
        primaryType: 'bar',
        seriesTypes: ['bar', 'bar', 'bar'],
      },
    ]);
    expect(unzipChart(out)).toBe(plain);
  });

  test('splits plotArea into bar + line groups when seriesTypes differs', async () => {
    const { injectMixedChartTypes } = await import('../sheetXml');
    const plain = makePlainChartXml();
    const out = injectMixedChartTypes(zipChart(plain), [
      {
        primaryType: 'bar',
        seriesTypes: ['bar', 'line', 'bar'],
      },
    ]);
    const xml = unzipChart(out);
    // Now we should see <c:plotArea> contain both barChart and lineChart groups.
    expect(xml).toContain('<c:barChart');
    expect(xml).toContain('<c:lineChart');

    // And each group should carry its own axId pair.
    expect((xml.match(/<c:axId /g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
});

describe('chartSeriesTypes importer', () => {
  test('single-group charts return undefined, multi-group returns per-series type array', async () => {
    const { chartSeriesTypes } = await import('../sheetXml');
    const plainXml = makePlainChartXml();
    const mixedXml = makeMixedChartXml();
    const plainDoc = new DOMParser().parseFromString(plainXml, 'application/xml');
    const mixedDoc = new DOMParser().parseFromString(mixedXml, 'application/xml');
    const plainResult = chartSeriesTypes(plainDoc);
    const mixedResult = chartSeriesTypes(mixedDoc);
    expect(plainResult).toBeUndefined();
    expect(mixedResult).toEqual(['bar', 'line', 'bar']);
  });
});
