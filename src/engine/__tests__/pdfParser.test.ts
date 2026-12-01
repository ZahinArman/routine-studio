import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  DAY_ORDER,
  TIME_WINDOWS,
  classifyTimeWindow,
  detectDayConvention,
  formatMinutes,
  formatTimeRange,
  normalizeCourseCode,
  parseDayTokens,
  parseTimeRange,
  sectionsOverlap,
  slotsOverlap,
} from '../timeAndDays';
import {
  extractFromSections,
  extractSelectedCourses,
  indexFromSections,
  indexPdfCatalog,
} from '../pdfParser';
import {
  SAMPLE_DATASETS,
  generateSamplePdfBytes,
  getSampleSections,
} from '../sampleDatasets';

async function createTabularPdf(options: {
  includeFaculty: boolean;
  rows: Array<{
    course: string;
    title: string;
    sec: string;
    faculty?: string;
    day: string;
    time: string;
    room: string;
    seats: string;
  }>;
  rowsPerPage?: number;
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const rowsPerPage = options.rowsPerPage ?? 22;

  const cols = options.includeFaculty
    ? [
        { label: 'Course Code', x: 36 },
        { label: 'Course Title', x: 112 },
        { label: 'Sec', x: 280 },
        { label: 'Faculty', x: 320 },
        { label: 'Day', x: 435 },
        { label: 'Time', x: 485 },
        { label: 'Room', x: 630 },
        { label: 'Seats', x: 700 },
      ]
    : [
        { label: 'Course Code', x: 36 },
        { label: 'Course Title', x: 112 },
        { label: 'Sec', x: 300 },
        { label: 'Day', x: 355 },
        { label: 'Time', x: 415 },
        { label: 'Room', x: 580 },
        { label: 'Seats', x: 660 },
      ];

  for (let start = 0; start < options.rows.length; start += rowsPerPage) {
    const page = pdfDoc.addPage([792, 612]);
    let y = 560;

    for (const c of cols) {
      page.drawText(c.label, { x: c.x, y, size: 9, font: bold });
    }
    y -= 20;

    const slice = options.rows.slice(start, start + rowsPerPage);
    for (const r of slice) {
      const vals = options.includeFaculty
        ? [r.course, r.title, r.sec, r.faculty ?? '', r.day, r.time, r.room, r.seats]
        : [r.course, r.title, r.sec, r.day, r.time, r.room, r.seats];
      for (let i = 0; i < cols.length; i++) {
        if (!vals[i]) continue;
        page.drawText(vals[i], { x: cols[i].x, y, size: 8.5, font });
      }
      y -= 18;
    }
  }

  return pdfDoc.save();
}

async function createHeaderlessPdf(lines: string[]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.addPage([792, 612]);
  let y = 560;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9.5, font });
    y -= 20;
  }
  return pdfDoc.save();
}

describe('timeAndDays utilities', () => {
  it('defines DAY_ORDER and TIME_WINDOWS accurately', () => {
    expect(DAY_ORDER).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    expect(TIME_WINDOWS.morning).toMatchObject({ startMin: 480, endMin: 690 });
    expect(TIME_WINDOWS.noon).toMatchObject({ startMin: 690, endMin: 870 });
    expect(TIME_WINDOWS.afternoon).toMatchObject({ startMin: 870, endMin: 1050 });
    expect(TIME_WINDOWS.evening).toMatchObject({ startMin: 1050, endMin: 1290 });
  });

  it('parses 12h, 24h, dot-separated, and smart-ambiguity time ranges', () => {
    expect(parseTimeRange('8:00 AM - 9:30 AM')).toEqual({ startMin: 480, endMin: 570 });
    expect(parseTimeRange('08:00AM-09:30AM')).toEqual({ startMin: 480, endMin: 570 });
    expect(parseTimeRange('11:20 am to 12:50 pm')).toEqual({ startMin: 680, endMin: 770 });
    expect(parseTimeRange('1:00-2:30 PM')).toEqual({ startMin: 780, endMin: 870 });
    expect(parseTimeRange('11:00-12:30 PM')).toEqual({ startMin: 660, endMin: 750 });
    expect(parseTimeRange('08.00 - 09.30 AM')).toEqual({ startMin: 480, endMin: 570 });
    expect(parseTimeRange('08:00-09:30')).toEqual({ startMin: 480, endMin: 570 });
    expect(parseTimeRange('14:40 - 16:10')).toEqual({ startMin: 880, endMin: 970 });
    expect(parseTimeRange('101-102')).toBeNull();
  });

  it('detects South Asian vs US day conventions and parses day tokens', () => {
    expect(detectDayConvention(['ST', 'MW', 'RA'])).toBe('south-asian');
    expect(detectDayConvention(['SR', 'TA', 'A'])).toBe('south-asian');
    expect(detectDayConvention(['MWF', 'TR', 'TuTh'])).toBe('us-standard');
    expect(detectDayConvention(['MW', 'Sun, Tue'])).toBe('south-asian');

    expect(parseDayTokens('ST', 'south-asian')).toEqual(['Sun', 'Tue']);
    expect(parseDayTokens('RA', 'south-asian')).toEqual(['Thu', 'Sat']);
    expect(parseDayTokens('SR', 'south-asian')).toEqual(['Sun', 'Thu']);
    expect(parseDayTokens('TA', 'south-asian')).toEqual(['Tue', 'Sat']);
    expect(parseDayTokens('MWF', 'us-standard')).toEqual(['Mon', 'Wed', 'Fri']);
    expect(parseDayTokens('TR', 'us-standard')).toEqual(['Tue', 'Thu']);
    expect(parseDayTokens('TuTh', 'us-standard')).toEqual(['Tue', 'Thu']);
    expect(parseDayTokens('Sun, Tue', 'south-asian')).toEqual(['Sun', 'Tue']);
    expect(parseDayTokens('Mon/Wed/Fri', 'south-asian')).toEqual(['Mon', 'Wed', 'Fri']);
    expect(parseDayTokens('Thursday', 'south-asian')).toEqual(['Thu']);
  });

  it('formats minutes, checks overlaps, classifies windows, and normalizes codes', () => {
    expect(formatMinutes(480)).toBe('8:00 AM');
    expect(formatMinutes(880)).toBe('2:40 PM');
    expect(formatTimeRange(480, 570)).toBe('8:00 AM - 9:30 AM');
    expect(normalizeCourseCode('cse 220')).toBe('CSE220');
    expect(normalizeCourseCode('cse-221a')).toBe('CSE221A');

    expect(classifyTimeWindow(480, 570)).toBe('morning');
    expect(classifyTimeWindow(720, 810)).toBe('noon');
    expect(classifyTimeWindow(880, 970)).toBe('afternoon');
    expect(classifyTimeWindow(1080, 1170)).toBe('evening');

    expect(
      slotsOverlap(
        { day: 'Sun', startMin: 480, endMin: 570 },
        { day: 'Sun', startMin: 570, endMin: 660 },
      ),
    ).toBe(false);
    expect(
      slotsOverlap(
        { day: 'Sun', startMin: 480, endMin: 570 },
        { day: 'Sun', startMin: 540, endMin: 630 },
      ),
    ).toBe(true);
  });
});

describe('pdfParser with real generated PDFs', () => {
  it('parses a multi-page tabular PDF WITH faculty column and filters selected courses', async () => {
    const rows = Array.from({ length: 24 }, (_, idx) => {
      const courseIdx = Math.floor(idx / 4);
      const codes = ['CSE220', 'CSE221', 'MAT215', 'ENG102', 'PHY112', 'STA201'];
      const titles = [
        'Data Structures',
        'Algorithms',
        'Complex Variables',
        'English Composition',
        'Physics II',
        'Statistics',
      ];
      const facs = ['Dr. A. Rahman', 'Dr. N. Islam', 'Prof. K. Zaman', 'L. Ferdous'];
      const days = ['ST', 'MW', 'RA', 'SR'];
      const times = [
        '8:00 AM - 9:30 AM',
        '9:40 AM - 11:10 AM',
        '11:20 AM - 12:50 PM',
        '2:00 PM - 3:30 PM',
      ];

      return {
        course: codes[courseIdx],
        title: titles[courseIdx],
        sec: `0${(idx % 4) + 1}`,
        faculty: facs[idx % facs.length],
        day: days[idx % days.length],
        time: times[idx % times.length],
        room: `UB${201 + idx}`,
        seats: '30/40',
      };
    });

    const pdfBytes = await createTabularPdf({
      includeFaculty: true,
      rows,
      rowsPerPage: 10,
    });

    const index = await indexPdfCatalog(pdfBytes, 'offering.pdf');
    expect(index.pageCount).toBe(3);
    expect(index.totalSectionsScanned).toBe(24);
    expect(index.hasFacultyData).toBe(true);
    expect(index.detectedConvention).toBe('south-asian');
    expect(index.courses).toHaveLength(6);
    expect(index.sampleRows.length).toBeLessThanOrEqual(15);
    expect(index.sampleRows.length).toBe(15);

    const extracted = await extractSelectedCourses(pdfBytes, ['cse 220', 'ENG102']);
    expect(extracted.hasFacultyData).toBe(true);
    expect(extracted.retainedSectionCount).toBe(8);
    expect(extracted.discardedSectionCount).toBe(16);
    expect(extracted.sectionsByCourse.CSE220).toHaveLength(4);
    expect(extracted.sectionsByCourse.ENG102).toHaveLength(4);
    expect(extracted.sectionsByCourse.CSE220[0].faculty).toBeTruthy();
  });

  it('parses a tabular PDF WITHOUT faculty column and sets faculty=null and hasFacultyData=false', async () => {
    const pdfBytes = await createTabularPdf({
      includeFaculty: false,
      rows: [
        { course: 'CSE110', title: 'Programming I', sec: '01', day: 'ST', time: '08:00 AM - 09:30 AM', room: 'UB101', seats: '35/40' },
        { course: 'CSE110', title: 'Programming I', sec: '02', day: 'MW', time: '09:30 AM - 11:00 AM', room: 'UB102', seats: '28/40' },
        { course: 'MAT110', title: 'Calculus I', sec: '01', day: 'RA', time: '11:00 AM - 12:30 PM', room: 'NAC201', seats: '32/40' },
        { course: 'ENG101', title: 'English I', sec: '01', day: 'ST', time: '02:00 PM - 03:30 PM', room: 'SAC101', seats: '30/35' },
      ],
    });

    const index = await indexPdfCatalog(pdfBytes, 'no-faculty.pdf');
    expect(index.hasFacultyData).toBe(false);
    expect(index.totalSectionsScanned).toBe(4);
    for (const c of index.courses) {
      expect(c.hasFacultyData).toBe(false);
      expect(c.faculties).toEqual([]);
    }

    const extracted = await extractSelectedCourses(pdfBytes, ['CSE110', 'MAT110']);
    expect(extracted.hasFacultyData).toBe(false);
    expect(extracted.retainedSectionCount).toBe(3);
    expect(extracted.discardedSectionCount).toBe(1);
    for (const sec of [
      ...extracted.sectionsByCourse.CSE110,
      ...extracted.sectionsByCourse.MAT110,
    ]) {
      expect(sec.faculty).toBeNull();
    }
  });

  it('parses a messy/headerless PDF with 24h times, multi-slot rows, and continuation lab rows', async () => {
    const pdfBytes = await createHeaderlessPdf([
      'Spring Semester Advising Schedule',
      'CSE 220 Data Structures Sec 01 ST 08:00-09:30 Room UB201 Dr. A. Rahman',
      'Lab: R 14:40 - 16:10 LAB-301',
      'CSE 320 Data Communications Sec 02 ST 09:40-11:10 / R 14:40-16:10 UB305',
      'ART 105 Art History Sec 01 MW 14:40 - 16:10 NAC102',
    ]);

    const index = await indexPdfCatalog(pdfBytes, 'messy.pdf');
    expect(index.totalSectionsScanned).toBe(3);
    expect(index.courses.map((c) => c.code)).toEqual(['ART105', 'CSE220', 'CSE320']);

    const extracted = await extractSelectedCourses(pdfBytes, ['CSE220', 'CSE320', 'ART105']);
    expect(extracted.retainedSectionCount).toBe(3);
    expect(extracted.discardedSectionCount).toBe(0);

    const cse220 = extracted.sectionsByCourse.CSE220[0];
    expect(cse220.sectionCode).toBe('01');
    expect(cse220.faculty).toBe('Dr. A. Rahman');
    expect(cse220.meetings).toHaveLength(3); // Sun, Tue lecture + Thu lab
    expect(cse220.meetings.find((m) => m.day === 'Thu')?.kind).toBe('lab');
    expect(cse220.meetings.find((m) => m.day === 'Thu')?.startMin).toBe(880);

    const cse320 = extracted.sectionsByCourse.CSE320[0];
    expect(cse320.meetings).toHaveLength(3); // Sun, Tue 09:40-11:10 + Thu 14:40-16:10
    expect(cse320.meetings.map((m) => m.day)).toEqual(['Sun', 'Tue', 'Thu']);

    const art105 = extracted.sectionsByCourse.ART105[0];
    expect(art105.meetings.map((m) => m.day)).toEqual(['Mon', 'Wed']);
  });

  it('auto-detects US-standard (MWF/TR/TuTh) tabular PDFs', async () => {
    const pdfBytes = await createTabularPdf({
      includeFaculty: true,
      rows: [
        { course: 'CS101', title: 'Intro to CS', sec: 'A', faculty: 'Dr. Smith', day: 'MWF', time: '10:00 AM - 10:50 AM', room: 'H101', seats: '40/45' },
        { course: 'MATH201', title: 'Linear Algebra', sec: 'B', faculty: 'Prof. Lee', day: 'TR', time: '1:00-2:15 PM', room: 'M204', seats: '25/30' },
        { course: 'PHYS101', title: 'Mechanics', sec: 'C', faculty: 'Dr. Patel', day: 'TuTh', time: '08.00 - 09.15 AM', room: 'P110', seats: '20/25' },
      ],
    });

    const index = await indexPdfCatalog(pdfBytes, 'us-schedule.pdf');
    expect(index.detectedConvention).toBe('us-standard');
    expect(index.totalSectionsScanned).toBe(3);

    const extracted = await extractSelectedCourses(pdfBytes, ['CS101', 'MATH201', 'PHYS101']);
    expect(extracted.sectionsByCourse.CS101[0].meetings.map((m) => m.day)).toEqual([
      'Mon',
      'Wed',
      'Fri',
    ]);
    expect(extracted.sectionsByCourse.MATH201[0].meetings.map((m) => m.day)).toEqual([
      'Tue',
      'Thu',
    ]);
    expect(extracted.sectionsByCourse.MATH201[0].meetings[0]).toMatchObject({
      startMin: 780,
      endMin: 855,
    });
  });
});

describe('sampleDatasets & PDF round-trips', () => {
  it('round-trips all 3 generated sample PDFs through indexPdfCatalog and extractSelectedCourses', async () => {
    expect(SAMPLE_DATASETS).toHaveLength(3);

    for (const meta of SAMPLE_DATASETS) {
      const sampleSections = getSampleSections(meta.id);
      const directIndex = indexFromSections(sampleSections, `${meta.id}.pdf`);
      const pdfBytes = await generateSamplePdfBytes(meta.id);
      const pdfIndex = await indexPdfCatalog(pdfBytes, `${meta.id}.pdf`);

      expect(pdfIndex.courses).toHaveLength(meta.courseCount);
      expect(pdfIndex.totalSectionsScanned).toBe(meta.sectionCount);
      expect(pdfIndex.hasFacultyData).toBe(meta.hasFacultyData);
      expect(directIndex.courses.map((c) => c.code)).toEqual(
        pdfIndex.courses.map((c) => c.code),
      );

      const directExtract = extractFromSections(
        sampleSections,
        meta.recommendedCourses,
      );
      const pdfExtract = await extractSelectedCourses(
        pdfBytes,
        meta.recommendedCourses,
      );
      expect(pdfExtract.retainedSectionCount).toBe(
        directExtract.retainedSectionCount,
      );
      expect(pdfExtract.discardedSectionCount).toBe(
        directExtract.discardedSectionCount,
      );
      expect(pdfExtract.hasFacultyData).toBe(meta.hasFacultyData);
    }
  });

  it('verifies cs-with-faculty 3-day vs 4-day trade-off and labs-and-conflicts overlap', async () => {
    const csSections = getSampleSections('cs-with-faculty');
    const extracted = extractFromSections(csSections, [
      'CSE220',
      'CSE221',
      'MAT215',
      'ENG102',
    ]);

    // All-preferred-faculty combination fits in 4 days without conflicts
    const allPreferred = [
      extracted.sectionsByCourse.CSE220.find((s) => s.faculty === 'Dr. A. Rahman')!,
      extracted.sectionsByCourse.CSE221.find((s) => s.faculty === 'Dr. N. Islam')!,
      extracted.sectionsByCourse.MAT215.find((s) => s.faculty === 'Prof. K. Zaman')!,
      extracted.sectionsByCourse.ENG102.find((s) => s.faculty === 'L. Ferdous')!,
    ];
    for (let i = 0; i < allPreferred.length; i++) {
      for (let j = i + 1; j < allPreferred.length; j++) {
        expect(sectionsOverlap(allPreferred[i], allPreferred[j])).toBe(false);
      }
    }
    const fourDays = new Set(
      allPreferred.flatMap((s) => s.meetings.map((m) => m.day)),
    );
    expect(fourDays.size).toBe(4);

    // Alternative 3-day (Sun, Tue, Thu) combination exists without conflicts
    const threeDayCombo = [
      extracted.sectionsByCourse.CSE220.find((s) => s.sectionCode === '02')!,
      extracted.sectionsByCourse.CSE221.find((s) => s.sectionCode === '01')!,
      extracted.sectionsByCourse.MAT215.find((s) => s.sectionCode === '01')!,
      extracted.sectionsByCourse.ENG102.find((s) => s.sectionCode === '03')!,
    ];
    for (let i = 0; i < threeDayCombo.length; i++) {
      for (let j = i + 1; j < threeDayCombo.length; j++) {
        expect(sectionsOverlap(threeDayCombo[i], threeDayCombo[j])).toBe(false);
      }
    }
    const threeDays = new Set(
      threeDayCombo.flatMap((s) => s.meetings.map((m) => m.day)),
    );
    expect(threeDays.size).toBe(3);

    // Labs & conflicts dataset: CSE420 and CSE421 clash, and lab meetings round-trip via PDF
    const labPdfBytes = await generateSamplePdfBytes('labs-and-conflicts');
    const labExtracted = await extractSelectedCourses(labPdfBytes, [
      'CSE310',
      'CSE420',
      'CSE421',
    ]);
    expect(labExtracted.sectionsByCourse.CSE310[0].meetings.some((m) => m.kind === 'lab')).toBe(
      true,
    );
    expect(
      sectionsOverlap(
        labExtracted.sectionsByCourse.CSE420[0],
        labExtracted.sectionsByCourse.CSE421[0],
      ),
    ).toBe(true);
  });
});

describe('EWU-style multi-page PDF parsing edge cases', () => {
  it('parses kerning-split headers/times, rotated watermarks, wrapped text, co-taught & cross-page sections, and edge course codes', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const drawHeader = (page: ReturnType<typeof pdfDoc.addPage>, y: number) => {
      // Split "Course" and "Timing" into tight kerning fragments to simulate Chrome/jsPDF output
      page.drawText('C', { x: 40, y, size: 9, font: bold });
      page.drawText('ourse', { x: 46.5, y, size: 9, font: bold });
      page.drawText('Sec', { x: 115, y, size: 9, font: bold });
      page.drawText('Faculty', { x: 160, y, size: 9, font: bold });
      page.drawText('Capacity', { x: 235, y, size: 9, font: bold });
      page.drawText('T', { x: 300, y, size: 9, font: bold });
      page.drawText('iming', { x: 305.5, y, size: 9, font: bold });
      page.drawText('Room No', { x: 455, y, size: 9, font: bold });
    };

    const drawWatermark = (page: ReturnType<typeof pdfDoc.addPage>) => {
      page.drawText('Not for selfish', {
        x: 180,
        y: 350,
        size: 36,
        font: bold,
        color: rgb(0.85, 0.85, 0.85),
        rotate: degrees(45),
      });
    };

    type EwuRow = {
      course: string;
      sec: string;
      faculty: string;
      cap: string;
      timing: string;
      room: string;
      wrapFaculty?: string;
      wrapRoom?: string;
      kerningTime?: boolean;
    };

    const drawRow = (
      page: ReturnType<typeof pdfDoc.addPage>,
      y: number,
      row: EwuRow,
    ): number => {
      if (row.course) page.drawText(row.course, { x: 40, y, size: 8.5, font });
      if (row.sec) page.drawText(row.sec, { x: 115, y, size: 8.5, font });
      if (row.faculty) page.drawText(row.faculty, { x: 160, y, size: 8.5, font });
      if (row.cap) page.drawText(row.cap, { x: 235, y, size: 8.5, font });
      if (row.kerningTime) {
        page.drawText('M 10', { x: 300, y, size: 8.5, font });
        page.drawText(':', { x: 319, y, size: 8.5, font });
        page.drawText('10 AM - 11', { x: 321.5, y, size: 8.5, font });
        page.drawText(':', { x: 364.5, y, size: 8.5, font });
        page.drawText('40 AM', { x: 367, y, size: 8.5, font });
      } else if (row.timing) {
        page.drawText(row.timing, { x: 300, y, size: 8.5, font });
      }
      if (row.room) page.drawText(row.room, { x: 455, y, size: 8.5, font });

      let nextY = y - 16;
      if (row.wrapFaculty || row.wrapRoom) {
        if (row.wrapFaculty) {
          page.drawText(row.wrapFaculty, { x: 160, y: y - 10, size: 8.5, font });
        }
        if (row.wrapRoom) {
          page.drawText(row.wrapRoom, { x: 455, y: y - 10, size: 8.5, font });
        }
        nextY -= 12;
      }
      return nextY;
    };

    // Page 1
    const p1 = pdfDoc.addPage([612, 792]);
    p1.drawText('East West University', { x: 220, y: 750, size: 14, font: bold });
    p1.drawText('Offered Courses (Spring-2027) Updated (11/24/2026, 01:29:27 PM)', {
      x: 130,
      y: 730,
      size: 10,
      font,
    });
    p1.drawText('Generated from https://ewucoursetracker.live/', {
      x: 190,
      y: 715,
      size: 8.5,
      font,
    });
    drawWatermark(p1);
    drawHeader(p1, 685);

    const page1Rows: EwuRow[] = [
      { course: 'CSE101', sec: '1', faculty: 'MAR', cap: '0/30', timing: '', room: '529 (C. Lab-1)', kerningTime: true },
      { course: 'CSE101', sec: '1', faculty: 'MAR', cap: '0/30', timing: 'W 10:10 AM - 11:40 AM', room: '114' },
      { course: 'CSE101', sec: '26', faculty: 'TBA1', cap: '0/30', timing: 'S 04:50 PM - 06:20 PM', room: '534 (C. Lab-4)' },
      { course: 'CSE103', sec: '12', faculty: 'AQUIB', cap: '0/30', timing: 'ST 04:50 PM - 06:20 PM', room: 'AB1-701' },
      { course: 'CSE103', sec: '12', faculty: 'KMSK', cap: '0/30', timing: 'W 01:30 PM - 03:30 PM', room: '215 (Virtual Reality and Augmented', wrapRoom: 'Reality Lab)' },
      { course: 'CSE200', sec: '8', faculty: 'RAFICHO', wrapFaculty: 'W', cap: '0/30', timing: 'M 01:30 PM - 03:30 PM', room: '227 (Human-Computer Interaction', wrapRoom: 'Lab)' },
      { course: 'EEE101', sec: '1', faculty: 'ADRN', cap: '0/30', timing: 'M 08:00 AM - 10:00 AM', room: '548 (Electrical Circuit Lab)' },
      { course: 'EEE101', sec: '1', faculty: 'ADRN', cap: '0/30', timing: 'M 08:00 AM - 10:00 AM', room: '559 (VLSI Lab)' },
      { course: 'EEE101', sec: '1', faculty: 'DAH', cap: '0/30', timing: 'TR 08:30 AM - 10:00 AM', room: '338' },
    ];

    let y = 660;
    for (const r of page1Rows) {
      y = drawRow(p1, y, r);
    }

    // Page 2 (cross-page split for CSE101 sec 26 + edge course codes)
    const p2 = pdfDoc.addPage([612, 792]);
    p2.drawText('ewucoursetracker.live', { x: 250, y: 760, size: 8, font });
    drawWatermark(p2);
    drawHeader(p2, 730);

    const page2Rows: EwuRow[] = [
      { course: 'CSE101', sec: '26', faculty: 'TBA2', cap: '0/30', timing: 'R 04:50 PM - 06:20 PM', room: '110' },
      { course: 'ENG_9503', sec: '1', faculty: 'MMNK', cap: '0/38', timing: 'M 05:30 PM - 08:30 PM', room: 'AB1-101' },
      { course: 'CE_451', sec: '1', faculty: 'DMTS', cap: '0/30', timing: 'MW 11:50 AM - 01:20 PM', room: 'AB2-201' },
      { course: 'CE451', sec: '1', faculty: 'FYH', cap: '0/38', timing: 'S 01:30 PM - 03:00 PM', room: 'LB-15 (Engineering Material Lab)Ð' },
      { course: 'LAW0421-101', sec: '1', faculty: 'NADIA', cap: '1/40', timing: 'MR 11:35 AM - 12:50 PM', room: 'FUB-204 (Allocated for LLB)' },
      { course: 'LAW0421-102', sec: '1', faculty: 'FRS', cap: '0/40', timing: 'SW 02:25 PM - 03:40 PM', room: 'FUB-204 (Allocated for LLB)' },
      { course: 'PHRM101', sec: '1', faculty: 'TBA', cap: '0/0', timing: 'S 10:10 AM - 11:25 AM', room: '333 (Allocated for Pharmacy)' },
      { course: 'PHRM101-L', sec: '1', faculty: 'TBA', cap: '0/0', timing: 'M 11:35 AM - 12:50 PM', room: '724 (Pharmacy Lab-1)' },
    ];

    y = 705;
    for (const r of page2Rows) {
      y = drawRow(p2, y, r);
    }

    const pdfBytes = await pdfDoc.save();
    const index = await indexPdfCatalog(pdfBytes, 'ewu-spring.pdf');

    expect(index.detectedConvention).toBe('south-asian');
    expect(index.hasFacultyData).toBe(true);
    // 11 unique courses: CSE101, CSE103, CSE200, EEE101, ENG_9503, CE_451, CE451, LAW0421-101, LAW0421-102, PHRM101, PHRM101-L
    expect(index.courses.map((c) => c.code)).toEqual([
      'CE_451',
      'CE451',
      'CSE101',
      'CSE103',
      'CSE200',
      'EEE101',
      'ENG_9503',
      'LAW0421-101',
      'LAW0421-102',
      'PHRM101',
      'PHRM101-L',
    ]);
    // 12 unique sections (CSE101 has 2: Sec 1 & Sec 26 merged across pages)
    expect(index.totalSectionsScanned).toBe(12);
    expect(index.courses.find((c) => c.code === 'CSE101')?.sectionCount).toBe(2);
    expect(index.courses.find((c) => c.code === 'CSE200')?.faculties).toEqual(['RAFICHOW']);
    expect(index.courses.find((c) => c.code === 'CSE103')?.faculties).toEqual(['AQUIB', 'KMSK']);
    expect(index.courses.find((c) => c.code === 'PHRM101')?.faculties).toEqual([]);

    // No watermark text leaked
    expect(index.sampleRows.some((r) => /selfish/i.test(r.raw))).toBe(false);

    const extracted = await extractSelectedCourses(pdfBytes, [
      'CSE101',
      'CSE103',
      'CSE200',
      'EEE101',
      'LAW0421-101',
      'CE451',
    ]);
    expect(extracted.retainedSectionCount).toBe(7);
    expect(extracted.discardedSectionCount).toBe(5);

    const cse101Sec1 = extracted.sectionsByCourse.CSE101.find((s) => s.sectionCode === '1')!;
    expect(cse101Sec1.meetings).toHaveLength(2); // Mon & Wed
    expect(cse101Sec1.meetings.map((m) => m.day)).toEqual(['Mon', 'Wed']);
    expect(cse101Sec1.meetings[0]).toMatchObject({ startMin: 610, endMin: 700 });

    const cse101Sec26 = extracted.sectionsByCourse.CSE101.find((s) => s.sectionCode === '26')!;
    expect(cse101Sec26.faculty).toBeNull(); // TBA1 & TBA2 ignored
    expect(cse101Sec26.meetings.map((m) => m.day)).toEqual(['Sun', 'Thu']); // merged across pages

    const cse103Sec12 = extracted.sectionsByCourse.CSE103[0];
    expect(cse103Sec12.faculty).toBe('AQUIB / KMSK');
    expect(cse103Sec12.meetings.map((m) => m.day)).toEqual(['Sun', 'Tue', 'Wed']);
    expect(cse103Sec12.meetings[2].kind).toBe('lab');

    const cse200Sec8 = extracted.sectionsByCourse.CSE200[0];
    expect(cse200Sec8.faculty).toBe('RAFICHOW');
    expect(cse200Sec8.meetings[0].kind).toBe('lab');

    const eee101Sec1 = extracted.sectionsByCourse.EEE101[0];
    expect(eee101Sec1.faculty).toBe('ADRN / DAH');
    // Mon dual-room lab merged into 1 slot + Tue & Thu lecture = 3 meetings
    expect(eee101Sec1.meetings).toHaveLength(3);
    expect(eee101Sec1.meetings[0].room).toContain('548');
    expect(eee101Sec1.meetings[0].room).toContain('559');

    const ce451Sec1 = extracted.sectionsByCourse.CE451[0];
    expect(ce451Sec1.meetings[0].room).not.toContain('Ð');
  });
});
