import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type {
  DayCode,
  DayConvention,
  MeetingSlot,
  Section,
} from '../types/advising';
import { formatTimeRange, parseDayTokens, parseTimeRange } from './timeAndDays';

export type SampleDatasetId =
  | 'cs-with-faculty'
  | 'no-faculty-sheet'
  | 'labs-and-conflicts';

export interface SampleDatasetMeta {
  id: SampleDatasetId;
  title: string;
  subtitle: string;
  description: string;
  courseCount: number;
  sectionCount: number;
  hasFacultyData: boolean;
  convention: Exclude<DayConvention, 'auto'>;
  tags: string[];
  recommendedCourses: string[];
}

interface RawSlotSpec {
  days: string;
  time: string;
  room: string;
  kind?: MeetingSlot['kind'];
}

interface RawSectionSpec {
  courseCode: string;
  courseTitle: string;
  sectionCode: string;
  faculty: string | null;
  slots: RawSlotSpec[];
  credits?: number;
  seatsInfo?: string;
}

function buildSection(spec: RawSectionSpec): Section {
  const meetings: MeetingSlot[] = [];
  for (const slot of spec.slots) {
    const days = parseDayTokens(slot.days, 'south-asian');
    const range = parseTimeRange(slot.time);
    if (!range) {
      throw new Error(`Invalid sample time range: ${slot.time}`);
    }
    for (const day of days) {
      meetings.push({
        day,
        startMin: range.startMin,
        endMin: range.endMin,
        room: slot.room,
        kind: slot.kind ?? 'lecture',
      });
    }
  }

  return {
    id: `${spec.courseCode}-${spec.sectionCode}`,
    courseCode: spec.courseCode,
    courseTitle: spec.courseTitle,
    sectionCode: spec.sectionCode,
    faculty: spec.faculty,
    meetings,
    credits: spec.credits ?? 3,
    seatsInfo: spec.seatsInfo ?? '32/40',
  };
}

const CS_WITH_FACULTY_SPECS: RawSectionSpec[] = [
  // CSE220 - Data Structures (7 sections) — top faculty Dr. A. Rahman only on MW
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '01', faculty: 'Dr. A. Rahman', slots: [{ days: 'MW', time: '09:30 AM - 11:00 AM', room: 'UB201' }], seatsInfo: '38/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '02', faculty: 'M. Hasan', slots: [{ days: 'ST', time: '08:00 AM - 09:30 AM', room: 'UB202' }], seatsInfo: '31/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '03', faculty: 'S. Karim', slots: [{ days: 'SR', time: '08:00 AM - 09:30 AM', room: 'UB203' }], seatsInfo: '29/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '04', faculty: 'T. Ahmed', slots: [{ days: 'RA', time: '11:00 AM - 12:30 PM', room: 'UB204' }], seatsInfo: '34/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '05', faculty: 'M. Hasan', slots: [{ days: 'ST', time: '02:00 PM - 03:30 PM', room: 'UB201' }], seatsInfo: '26/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '06', faculty: 'S. Karim', slots: [{ days: 'RA', time: '03:30 PM - 05:00 PM', room: 'UB205' }], seatsInfo: '22/40' },
  { courseCode: 'CSE220', courseTitle: 'Data Structures', sectionCode: '07', faculty: 'Dr. A. Rahman', slots: [{ days: 'MW', time: '02:00 PM - 03:30 PM', room: 'UB202' }], seatsInfo: '37/40' },

  // CSE221 - Algorithms (7 sections)
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '01', faculty: 'Dr. N. Islam', slots: [{ days: 'ST', time: '09:30 AM - 11:00 AM', room: 'UB301' }], seatsInfo: '36/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '02', faculty: 'T. Ahmed', slots: [{ days: 'SR', time: '09:30 AM - 11:00 AM', room: 'UB302' }], seatsInfo: '30/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '03', faculty: 'M. Hasan', slots: [{ days: 'ST', time: '11:00 AM - 12:30 PM', room: 'UB303' }], seatsInfo: '28/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '04', faculty: 'F. Chowdhury', slots: [{ days: 'MW', time: '12:30 PM - 02:00 PM', room: 'UB304' }], seatsInfo: '33/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '05', faculty: 'T. Ahmed', slots: [{ days: 'RA', time: '02:00 PM - 03:30 PM', room: 'UB301' }], seatsInfo: '25/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '06', faculty: 'Dr. N. Islam', slots: [{ days: 'MW', time: '11:00 AM - 12:30 PM', room: 'UB305' }], seatsInfo: '39/40' },
  { courseCode: 'CSE221', courseTitle: 'Algorithms', sectionCode: '07', faculty: 'F. Chowdhury', slots: [{ days: 'ST', time: '05:30 PM - 07:00 PM', room: 'UB302' }], seatsInfo: '19/40' },

  // CSE230 - Discrete Mathematics (6 sections)
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '01', faculty: 'Dr. R. Alam', slots: [{ days: 'ST', time: '08:00 AM - 09:30 AM', room: 'UB401' }], seatsInfo: '35/40' },
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '02', faculty: 'A. Sarker', slots: [{ days: 'MW', time: '08:00 AM - 09:30 AM', room: 'UB402' }], seatsInfo: '31/40' },
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '03', faculty: 'Dr. R. Alam', slots: [{ days: 'RA', time: '09:30 AM - 11:00 AM', room: 'UB401' }], seatsInfo: '34/40' },
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '04', faculty: 'N. Jahan', slots: [{ days: 'SR', time: '11:00 AM - 12:30 PM', room: 'UB403' }], seatsInfo: '27/40' },
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '05', faculty: 'A. Sarker', slots: [{ days: 'ST', time: '03:30 PM - 05:00 PM', room: 'UB402' }], seatsInfo: '24/40' },
  { courseCode: 'CSE230', courseTitle: 'Discrete Mathematics', sectionCode: '06', faculty: 'N. Jahan', slots: [{ days: 'MW', time: '05:30 PM - 07:00 PM', room: 'UB404' }], seatsInfo: '18/40' },

  // CSE320 - Data Communications (6 sections)
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '01', faculty: 'Dr. S. Hossain', slots: [{ days: 'MW', time: '09:30 AM - 11:00 AM', room: 'UB501' }], seatsInfo: '36/40' },
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '02', faculty: 'K. Mahmud', slots: [{ days: 'ST', time: '12:30 PM - 02:00 PM', room: 'UB502' }], seatsInfo: '32/40' },
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '03', faculty: 'Dr. S. Hossain', slots: [{ days: 'RA', time: '11:00 AM - 12:30 PM', room: 'UB501' }], seatsInfo: '35/40' },
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '04', faculty: 'K. Mahmud', slots: [{ days: 'SR', time: '02:00 PM - 03:30 PM', room: 'UB503' }], seatsInfo: '28/40' },
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '05', faculty: 'Z. Haque', slots: [{ days: 'ST', time: '03:30 PM - 05:00 PM', room: 'UB504' }], seatsInfo: '23/40' },
  { courseCode: 'CSE320', courseTitle: 'Data Communications', sectionCode: '06', faculty: 'Z. Haque', slots: [{ days: 'MW', time: '06:00 PM - 07:30 PM', room: 'UB502' }], seatsInfo: '20/40' },

  // CSE330 - Numerical Methods (6 sections)
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '01', faculty: 'Dr. T. Chowdhury', slots: [{ days: 'ST', time: '09:30 AM - 11:00 AM', room: 'UB506' }], seatsInfo: '34/40' },
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '02', faculty: 'B. Roy', slots: [{ days: 'MW', time: '11:00 AM - 12:30 PM', room: 'UB507' }], seatsInfo: '30/40' },
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '03', faculty: 'Dr. T. Chowdhury', slots: [{ days: 'RA', time: '08:00 AM - 09:30 AM', room: 'UB506' }], seatsInfo: '33/40' },
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '04', faculty: 'B. Roy', slots: [{ days: 'SR', time: '12:30 PM - 02:00 PM', room: 'UB508' }], seatsInfo: '26/40' },
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '05', faculty: 'P. Das', slots: [{ days: 'MW', time: '03:30 PM - 05:00 PM', room: 'UB507' }], seatsInfo: '21/40' },
  { courseCode: 'CSE330', courseTitle: 'Numerical Methods', sectionCode: '06', faculty: 'P. Das', slots: [{ days: 'RA', time: '05:30 PM - 07:00 PM', room: 'UB509' }], seatsInfo: '17/40' },

  // MAT215 - Complex Variables & Laplace (7 sections)
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '01', faculty: 'Prof. K. Zaman', slots: [{ days: 'ST', time: '11:00 AM - 12:30 PM', room: 'NAC201' }], seatsInfo: '37/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '02', faculty: 'F. Chowdhury', slots: [{ days: 'SR', time: '11:00 AM - 12:30 PM', room: 'NAC202' }], seatsInfo: '31/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '03', faculty: 'R. Sultana', slots: [{ days: 'MW', time: '08:00 AM - 09:30 AM', room: 'NAC203' }], seatsInfo: '29/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '04', faculty: 'R. Sultana', slots: [{ days: 'ST', time: '02:00 PM - 03:30 PM', room: 'NAC204' }], seatsInfo: '27/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '05', faculty: 'F. Chowdhury', slots: [{ days: 'MW', time: '02:00 PM - 03:30 PM', room: 'NAC202' }], seatsInfo: '25/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '06', faculty: 'R. Sultana', slots: [{ days: 'RA', time: '03:30 PM - 05:00 PM', room: 'NAC205' }], seatsInfo: '22/40' },
  { courseCode: 'MAT215', courseTitle: 'Complex Variables & Laplace', sectionCode: '07', faculty: 'Prof. K. Zaman', slots: [{ days: 'RA', time: '09:30 AM - 11:00 AM', room: 'NAC201' }], seatsInfo: '36/40' },

  // MAT216 - Linear Algebra & Fourier (6 sections)
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '01', faculty: 'Prof. K. Zaman', slots: [{ days: 'MW', time: '12:30 PM - 02:00 PM', room: 'NAC210' }], seatsInfo: '35/40' },
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '02', faculty: 'D. Sen', slots: [{ days: 'ST', time: '08:00 AM - 09:30 AM', room: 'NAC211' }], seatsInfo: '30/40' },
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '03', faculty: 'D. Sen', slots: [{ days: 'RA', time: '12:30 PM - 02:00 PM', room: 'NAC212' }], seatsInfo: '28/40' },
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '04', faculty: 'H. Uddin', slots: [{ days: 'SR', time: '03:30 PM - 05:00 PM', room: 'NAC211' }], seatsInfo: '24/40' },
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '05', faculty: 'H. Uddin', slots: [{ days: 'ST', time: '05:30 PM - 07:00 PM', room: 'NAC213' }], seatsInfo: '19/40' },
  { courseCode: 'MAT216', courseTitle: 'Linear Algebra & Fourier', sectionCode: '06', faculty: 'Prof. K. Zaman', slots: [{ days: 'ST', time: '09:30 AM - 11:00 AM', room: 'NAC210' }], seatsInfo: '34/40' },

  // ENG102 - English Composition (7 sections) — top faculty L. Ferdous only on MW / RA
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '01', faculty: 'L. Ferdous', slots: [{ days: 'MW', time: '11:00 AM - 12:30 PM', room: 'SAC301' }], seatsInfo: '33/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '02', faculty: 'A. Kabir', slots: [{ days: 'ST', time: '12:30 PM - 02:00 PM', room: 'SAC302' }], seatsInfo: '29/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '03', faculty: 'S. Rahman', slots: [{ days: 'SR', time: '12:30 PM - 02:00 PM', room: 'SAC303' }], seatsInfo: '28/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '04', faculty: 'A. Kabir', slots: [{ days: 'ST', time: '08:00 AM - 09:30 AM', room: 'SAC304' }], seatsInfo: '26/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '05', faculty: 'S. Rahman', slots: [{ days: 'MW', time: '03:30 PM - 05:00 PM', room: 'SAC302' }], seatsInfo: '24/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '06', faculty: 'A. Kabir', slots: [{ days: 'ST', time: '06:00 PM - 07:30 PM', room: 'SAC305' }], seatsInfo: '18/35' },
  { courseCode: 'ENG102', courseTitle: 'English Composition', sectionCode: '07', faculty: 'L. Ferdous', slots: [{ days: 'RA', time: '12:30 PM - 02:00 PM', room: 'SAC301' }], seatsInfo: '32/35' },

  // PHY112 - Principles of Physics II (6 sections)
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '01', faculty: 'Dr. I. Haq', slots: [{ days: 'ST', time: '11:00 AM - 12:30 PM', room: 'SAC401' }], seatsInfo: '35/40' },
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '02', faculty: 'M. Qureshi', slots: [{ days: 'MW', time: '09:30 AM - 11:00 AM', room: 'SAC402' }], seatsInfo: '31/40' },
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '03', faculty: 'Dr. I. Haq', slots: [{ days: 'RA', time: '08:00 AM - 09:30 AM', room: 'SAC401' }], seatsInfo: '34/40' },
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '04', faculty: 'M. Qureshi', slots: [{ days: 'SR', time: '02:00 PM - 03:30 PM', room: 'SAC403' }], seatsInfo: '27/40' },
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '05', faculty: 'E. Khan', slots: [{ days: 'ST', time: '03:30 PM - 05:00 PM', room: 'SAC404' }], seatsInfo: '22/40' },
  { courseCode: 'PHY112', courseTitle: 'Principles of Physics II', sectionCode: '06', faculty: 'E. Khan', slots: [{ days: 'MW', time: '05:30 PM - 07:00 PM', room: 'SAC402' }], seatsInfo: '19/40' },

  // BUS101 - Introduction to Business (6 sections)
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '01', faculty: 'R. Chowdhury', slots: [{ days: 'ST', time: '09:30 AM - 11:00 AM', room: 'NAC501' }], seatsInfo: '38/45' },
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '02', faculty: 'N. Akter', slots: [{ days: 'MW', time: '11:00 AM - 12:30 PM', room: 'NAC502' }], seatsInfo: '35/45' },
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '03', faculty: 'R. Chowdhury', slots: [{ days: 'RA', time: '11:00 AM - 12:30 PM', room: 'NAC501' }], seatsInfo: '33/45' },
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '04', faculty: 'N. Akter', slots: [{ days: 'SR', time: '08:00 AM - 09:30 AM', room: 'NAC503' }], seatsInfo: '29/45' },
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '05', faculty: 'Y. Siddiqui', slots: [{ days: 'ST', time: '02:00 PM - 03:30 PM', room: 'NAC504' }], seatsInfo: '26/45' },
  { courseCode: 'BUS101', courseTitle: 'Introduction to Business', sectionCode: '06', faculty: 'Y. Siddiqui', slots: [{ days: 'MW', time: '06:00 PM - 07:30 PM', room: 'NAC502' }], seatsInfo: '21/45' },

  // ECO101 - Principles of Microeconomics (6 sections)
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '01', faculty: 'Dr. F. Begum', slots: [{ days: 'MW', time: '08:00 AM - 09:30 AM', room: 'NAC601' }], seatsInfo: '36/40' },
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '02', faculty: 'S. Talukder', slots: [{ days: 'ST', time: '12:30 PM - 02:00 PM', room: 'NAC602' }], seatsInfo: '31/40' },
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '03', faculty: 'Dr. F. Begum', slots: [{ days: 'RA', time: '09:30 AM - 11:00 AM', room: 'NAC601' }], seatsInfo: '34/40' },
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '04', faculty: 'S. Talukder', slots: [{ days: 'SR', time: '11:00 AM - 12:30 PM', room: 'NAC603' }], seatsInfo: '28/40' },
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '05', faculty: 'J. Nahar', slots: [{ days: 'MW', time: '02:00 PM - 03:30 PM', room: 'NAC604' }], seatsInfo: '24/40' },
  { courseCode: 'ECO101', courseTitle: 'Principles of Microeconomics', sectionCode: '06', faculty: 'J. Nahar', slots: [{ days: 'RA', time: '05:30 PM - 07:00 PM', room: 'NAC602' }], seatsInfo: '18/40' },

  // STA201 - Elements of Statistics (6 sections)
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '01', faculty: 'Dr. M. Farooq', slots: [{ days: 'ST', time: '11:00 AM - 12:30 PM', room: 'SAC201' }], seatsInfo: '35/40' },
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '02', faculty: 'O. Sharif', slots: [{ days: 'MW', time: '12:30 PM - 02:00 PM', room: 'SAC202' }], seatsInfo: '32/40' },
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '03', faculty: 'Dr. M. Farooq', slots: [{ days: 'RA', time: '02:00 PM - 03:30 PM', room: 'SAC201' }], seatsInfo: '30/40' },
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '04', faculty: 'O. Sharif', slots: [{ days: 'SR', time: '09:30 AM - 11:00 AM', room: 'SAC203' }], seatsInfo: '27/40' },
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '05', faculty: 'G. Mustafa', slots: [{ days: 'ST', time: '03:30 PM - 05:00 PM', room: 'SAC204' }], seatsInfo: '22/40' },
  { courseCode: 'STA201', courseTitle: 'Elements of Statistics', sectionCode: '06', faculty: 'G. Mustafa', slots: [{ days: 'MW', time: '06:00 PM - 07:30 PM', room: 'SAC202' }], seatsInfo: '17/40' },
];

const NO_FACULTY_SPECS: RawSectionSpec[] = [
  // 10 courses, 5 sections each, faculty: null everywhere
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'ACT201',
    courseTitle: 'Financial Accounting',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['ST', 'MW', 'RA', 'SR', 'ST'][i], time: ['08:00 AM - 09:30 AM', '09:30 AM - 11:00 AM', '11:00 AM - 12:30 PM', '02:00 PM - 03:30 PM', '05:30 PM - 07:00 PM'][i], room: `BUS${101 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'BUS201',
    courseTitle: 'Business Communication',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['MW', 'ST', 'SR', 'RA', 'MW'][i], time: ['08:00 AM - 09:30 AM', '09:30 AM - 11:00 AM', '12:30 PM - 02:00 PM', '03:30 PM - 05:00 PM', '06:00 PM - 07:30 PM'][i], room: `BUS${201 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'CSE110',
    courseTitle: 'Programming Language I',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['ST', 'MW', 'RA', 'SR', 'MW'][i], time: ['09:30 AM - 11:00 AM', '11:00 AM - 12:30 PM', '08:00 AM - 09:30 AM', '02:00 PM - 03:30 PM', '03:30 PM - 05:00 PM'][i], room: `UB${101 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'CSE111',
    courseTitle: 'Programming Language II',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['MW', 'ST', 'SR', 'RA', 'ST'][i], time: ['09:30 AM - 11:00 AM', '11:00 AM - 12:30 PM', '08:00 AM - 09:30 AM', '12:30 PM - 02:00 PM', '03:30 PM - 05:00 PM'][i], room: `UB${111 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'ECO102',
    courseTitle: 'Principles of Macroeconomics',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['ST', 'RA', 'MW', 'ST', 'SR'][i], time: ['08:00 AM - 09:30 AM', '09:30 AM - 11:00 AM', '12:30 PM - 02:00 PM', '02:00 PM - 03:30 PM', '05:30 PM - 07:00 PM'][i], room: `NAC${301 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'ENG101',
    courseTitle: 'Fundamentals of English',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['SR', 'ST', 'MW', 'RA', 'MW'][i], time: ['09:30 AM - 11:00 AM', '12:30 PM - 02:00 PM', '08:00 AM - 09:30 AM', '02:00 PM - 03:30 PM', '05:30 PM - 07:00 PM'][i], room: `SAC${101 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'MAT110',
    courseTitle: 'Differential Calculus',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['ST', 'MW', 'RA', 'SR', 'ST'][i], time: ['11:00 AM - 12:30 PM', '08:00 AM - 09:30 AM', '09:30 AM - 11:00 AM', '12:30 PM - 02:00 PM', '03:30 PM - 05:00 PM'][i], room: `NAC${110 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'MAT120',
    courseTitle: 'Integral Calculus',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['MW', 'ST', 'SR', 'RA', 'MW'][i], time: ['11:00 AM - 12:30 PM', '09:30 AM - 11:00 AM', '02:00 PM - 03:30 PM', '08:00 AM - 09:30 AM', '06:00 PM - 07:30 PM'][i], room: `NAC${120 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'PHY111',
    courseTitle: 'Principles of Physics I',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['RA', 'ST', 'MW', 'SR', 'ST'][i], time: ['11:00 AM - 12:30 PM', '02:00 PM - 03:30 PM', '09:30 AM - 11:00 AM', '08:00 AM - 09:30 AM', '05:30 PM - 07:00 PM'][i], room: `SAC${211 + i}` }],
  })),
  ...(['01', '02', '03', '04', '05'] as const).map((sec, i): RawSectionSpec => ({
    courseCode: 'STA101',
    courseTitle: 'Introduction to Statistics',
    sectionCode: sec,
    faculty: null,
    slots: [{ days: ['ST', 'MW', 'RA', 'SR', 'MW'][i], time: ['12:30 PM - 02:00 PM', '02:00 PM - 03:30 PM', '03:30 PM - 05:00 PM', '11:00 AM - 12:30 PM', '08:00 AM - 09:30 AM'][i], room: `SAC${311 + i}` }],
  })),
];

const LABS_AND_CONFLICTS_SPECS: RawSectionSpec[] = [
  // CSE310 - OOP with Lab
  {
    courseCode: 'CSE310',
    courseTitle: 'Object Oriented Programming',
    sectionCode: '01',
    faculty: 'Dr. M. Karim',
    slots: [
      { days: 'ST', time: '08:00 AM - 09:30 AM', room: 'UB301', kind: 'lecture' },
      { days: 'W', time: '02:00 PM - 04:50 PM', room: 'LAB-201', kind: 'lab' },
    ],
  },
  {
    courseCode: 'CSE310',
    courseTitle: 'Object Oriented Programming',
    sectionCode: '02',
    faculty: 'S. Tabassum',
    slots: [
      { days: 'MW', time: '09:30 AM - 11:00 AM', room: 'UB302', kind: 'lecture' },
      { days: 'R', time: '02:00 PM - 04:50 PM', room: 'LAB-202', kind: 'lab' },
    ],
  },
  {
    courseCode: 'CSE310',
    courseTitle: 'Object Oriented Programming',
    sectionCode: '03',
    faculty: 'Dr. M. Karim',
    slots: [
      { days: 'RA', time: '08:00 AM - 09:30 AM', room: 'UB303', kind: 'lecture' },
      { days: 'T', time: '02:00 PM - 04:50 PM', room: 'LAB-201', kind: 'lab' },
    ],
  },

  // CSE341 - Microprocessors with Lab
  {
    courseCode: 'CSE341',
    courseTitle: 'Microprocessors',
    sectionCode: '01',
    faculty: 'A. Hossain',
    slots: [
      { days: 'ST', time: '09:30 AM - 11:00 AM', room: 'UB401', kind: 'lecture' },
      { days: 'M', time: '02:00 PM - 04:50 PM', room: 'LAB-301', kind: 'lab' },
    ],
  },
  {
    courseCode: 'CSE341',
    courseTitle: 'Microprocessors',
    sectionCode: '02',
    faculty: 'A. Hossain',
    slots: [
      { days: 'MW', time: '11:00 AM - 12:30 PM', room: 'UB402', kind: 'lecture' },
      { days: 'S', time: '02:00 PM - 04:50 PM', room: 'LAB-302', kind: 'lab' },
    ],
  },

  // CSE370 - Database Systems with Lab
  {
    courseCode: 'CSE370',
    courseTitle: 'Database Systems',
    sectionCode: '01',
    faculty: 'Dr. N. Islam',
    slots: [
      { days: 'MW', time: '08:00 AM - 09:30 AM', room: 'UB501', kind: 'lecture' },
      { days: 'R', time: '11:00 AM - 01:50 PM', room: 'LAB-401', kind: 'lab' },
    ],
  },
  {
    courseCode: 'CSE370',
    courseTitle: 'Database Systems',
    sectionCode: '02',
    faculty: 'F. Rahman',
    slots: [
      { days: 'ST', time: '02:00 PM - 03:30 PM', room: 'UB502', kind: 'lecture' },
      { days: 'W', time: '11:00 AM - 01:50 PM', room: 'LAB-402', kind: 'lab' },
    ],
  },

  // EEE201 - Electronic Circuits with Lab
  {
    courseCode: 'EEE201',
    courseTitle: 'Electronic Circuits',
    sectionCode: '01',
    faculty: 'Dr. Z. Ahmed',
    slots: [
      { days: 'RA', time: '09:30 AM - 11:00 AM', room: 'NAC401', kind: 'lecture' },
      { days: 'T', time: '11:00 AM - 01:50 PM', room: 'ELAB-1', kind: 'lab' },
    ],
  },
  {
    courseCode: 'EEE201',
    courseTitle: 'Electronic Circuits',
    sectionCode: '02',
    faculty: 'R. Chowdhury',
    slots: [
      { days: 'ST', time: '03:30 PM - 05:00 PM', room: 'NAC402', kind: 'lecture' },
      { days: 'M', time: '09:30 AM - 12:20 PM', room: 'ELAB-2', kind: 'lab' },
    ],
  },

  // Intentionally conflicting pair: CSE420 & CSE421 share only an overlapping ST slot
  {
    courseCode: 'CSE420',
    courseTitle: 'Compiler Design',
    sectionCode: '01',
    faculty: 'Dr. A. Rahman',
    slots: [
      { days: 'ST', time: '11:00 AM - 12:30 PM', room: 'UB601', kind: 'lecture' },
      { days: 'W', time: '02:00 PM - 04:50 PM', room: 'LAB-501', kind: 'lab' },
    ],
  },
  {
    courseCode: 'CSE421',
    courseTitle: 'Computer Networks',
    sectionCode: '01',
    faculty: 'Dr. S. Hossain',
    slots: [
      { days: 'ST', time: '11:30 AM - 01:00 PM', room: 'UB602', kind: 'lecture' },
      { days: 'M', time: '02:00 PM - 04:50 PM', room: 'LAB-502', kind: 'lab' },
    ],
  },
];

const DATASET_SPECS: Record<SampleDatasetId, RawSectionSpec[]> = {
  'cs-with-faculty': CS_WITH_FACULTY_SPECS,
  'no-faculty-sheet': NO_FACULTY_SPECS,
  'labs-and-conflicts': LABS_AND_CONFLICTS_SPECS,
};

export const SAMPLE_DATASETS: SampleDatasetMeta[] = [
  {
    id: 'cs-with-faculty',
    title: 'CS & Core Offerings (With Faculty)',
    subtitle: '12 courses • 76 sections • ST/MW/RA/SR schedule',
    description:
      'Full semester course offering with real instructor assignments, morning-to-evening slots, and built-in 3-day vs. 4-day faculty trade-offs.',
    courseCount: 12,
    sectionCount: CS_WITH_FACULTY_SPECS.length,
    hasFacultyData: true,
    convention: 'south-asian',
    tags: ['12 courses', 'Faculty enabled', '3 vs 4 day trade-off'],
    recommendedCourses: ['CSE220', 'CSE221', 'MAT215', 'ENG102'],
  },
  {
    id: 'no-faculty-sheet',
    title: 'General Advising Sheet (No Faculty Column)',
    subtitle: '10 courses • 50 sections • Schedule-only',
    description:
      'Department offering PDF without an instructor column. Demonstrates clean fallback where faculty scoring is disabled automatically.',
    courseCount: 10,
    sectionCount: NO_FACULTY_SPECS.length,
    hasFacultyData: false,
    convention: 'south-asian',
    tags: ['10 courses', 'No faculty column', 'Schedule-first'],
    recommendedCourses: ['CSE110', 'MAT110', 'ENG101', 'PHY111'],
  },
  {
    id: 'labs-and-conflicts',
    title: 'Lab Sections & Conflict Diagnosis',
    subtitle: '6 courses • Lecture + 3h Lab • Intentional clash pair',
    description:
      'Multi-meeting lecture + lab courses including an intentional conflict between CSE420 and CSE421 to test conflict diagnosis.',
    courseCount: 6,
    sectionCount: LABS_AND_CONFLICTS_SPECS.length,
    hasFacultyData: true,
    convention: 'south-asian',
    tags: ['Lecture + Lab', 'Conflict test', 'CSE420 vs CSE421'],
    recommendedCourses: ['CSE310', 'CSE370', 'CSE420', 'CSE421'],
  },
];

export function getSampleSections(id: SampleDatasetId): Section[] {
  const specs = DATASET_SPECS[id];
  return specs.map(buildSection);
}

const DAY_TO_SOUTH_ASIAN_LETTER: Record<DayCode, string> = {
  Sun: 'S',
  Mon: 'M',
  Tue: 'T',
  Wed: 'W',
  Thu: 'R',
  Fri: 'F',
  Sat: 'A',
};

function groupMeetingsForPdfRows(
  section: Section,
): Array<{
  dayCode: string;
  timeRange: string;
  room: string;
  kind: MeetingSlot['kind'];
}> {
  const groups = new Map<
    string,
    {
      days: DayCode[];
      startMin: number;
      endMin: number;
      room: string;
      kind: MeetingSlot['kind'];
    }
  >();

  for (const m of section.meetings) {
    const key = `${m.kind ?? 'lecture'}|${m.startMin}|${m.endMin}|${m.room ?? ''}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        days: [],
        startMin: m.startMin,
        endMin: m.endMin,
        room: m.room ?? 'TBA',
        kind: m.kind ?? 'lecture',
      };
      groups.set(key, g);
    }
    g.days.push(m.day);
  }

  return [...groups.values()].map((g) => ({
    dayCode: g.days.map((d) => DAY_TO_SOUTH_ASIAN_LETTER[d]).join(''),
    timeRange: formatTimeRange(g.startMin, g.endMin),
    room: g.room,
    kind: g.kind,
  }));
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

/**
 * Generates a real multi-page tabular PDF in memory for any sample dataset,
 * suitable for downloading or round-tripping through `indexPdfCatalog`.
 */
export async function generateSamplePdfBytes(
  id: SampleDatasetId,
): Promise<Uint8Array> {
  const meta = SAMPLE_DATASETS.find((d) => d.id === id);
  const sections = getSampleSections(id);
  const includeFaculty = meta?.hasFacultyData ?? true;

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 792; // US Letter Landscape
  const pageHeight = 612;
  const topY = 560;
  const bottomMargin = 48;
  const rowHeight = 17;

  const cols = includeFaculty
    ? [
        { label: 'Course', x: 36, maxChars: 10 },
        { label: 'Title', x: 98, maxChars: 28 },
        { label: 'Sec', x: 268, maxChars: 6 },
        { label: 'Faculty', x: 306, maxChars: 20 },
        { label: 'Day', x: 432, maxChars: 8 },
        { label: 'Time', x: 484, maxChars: 24 },
        { label: 'Room', x: 628, maxChars: 10 },
        { label: 'Seats', x: 698, maxChars: 10 },
      ]
    : [
        { label: 'Course', x: 36, maxChars: 10 },
        { label: 'Title', x: 106, maxChars: 34 },
        { label: 'Sec', x: 310, maxChars: 6 },
        { label: 'Day', x: 368, maxChars: 8 },
        { label: 'Time', x: 432, maxChars: 24 },
        { label: 'Room', x: 596, maxChars: 10 },
        { label: 'Seats', x: 682, maxChars: 10 },
      ];

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = topY;

  const drawPageHeader = (pageNumber: number): void => {
    page.drawText(meta?.title ?? 'Course Offering Sheet', {
      x: 36,
      y: topY + 18,
      size: 12,
      font: fontBold,
      color: rgb(0.1, 0.14, 0.22),
    });
    page.drawText(`Page ${pageNumber}`, {
      x: 716,
      y: topY + 18,
      size: 9,
      font: fontRegular,
      color: rgb(0.35, 0.4, 0.5),
    });

    cursorY = topY - 8;
    for (const col of cols) {
      page.drawText(col.label, {
        x: col.x,
        y: cursorY,
        size: 9,
        font: fontBold,
        color: rgb(0.12, 0.16, 0.24),
      });
    }
    cursorY -= 6;
    page.drawLine({
      start: { x: 36, y: cursorY },
      end: { x: pageWidth - 36, y: cursorY },
      thickness: 0.75,
      color: rgb(0.7, 0.75, 0.82),
    });
    cursorY -= 14;
  };

  let pageNumber = 1;
  drawPageHeader(pageNumber);

  for (const section of sections) {
    const grouped = groupMeetingsForPdfRows(section);
    for (let idx = 0; idx < grouped.length; idx++) {
      if (cursorY < bottomMargin) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        pageNumber += 1;
        drawPageHeader(pageNumber);
      }

      const meeting = grouped[idx];
      const isContinuation = idx > 0;
      const values = includeFaculty
        ? [
            isContinuation ? '' : section.courseCode,
            isContinuation
              ? `${meeting.kind === 'lab' ? 'Lab' : 'Tutorial'} Session`
              : section.courseTitle,
            isContinuation ? '' : section.sectionCode,
            isContinuation ? '' : (section.faculty ?? 'TBA'),
            meeting.dayCode,
            meeting.timeRange,
            meeting.room,
            isContinuation ? '' : (section.seatsInfo ?? ''),
          ]
        : [
            isContinuation ? '' : section.courseCode,
            isContinuation
              ? `${meeting.kind === 'lab' ? 'Lab' : 'Tutorial'} Session`
              : section.courseTitle,
            isContinuation ? '' : section.sectionCode,
            meeting.dayCode,
            meeting.timeRange,
            meeting.room,
            isContinuation ? '' : (section.seatsInfo ?? ''),
          ];

      for (let c = 0; c < cols.length; c++) {
        const val = values[c];
        if (!val) continue;
        page.drawText(truncateText(val, cols[c].maxChars), {
          x: cols[c].x,
          y: cursorY,
          size: 8.5,
          font: fontRegular,
          color: rgb(0.15, 0.18, 0.24),
        });
      }

      cursorY -= rowHeight;
    }
  }

  return pdfDoc.save();
}
