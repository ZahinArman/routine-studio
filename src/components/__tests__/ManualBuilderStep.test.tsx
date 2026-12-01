// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sectionsConflict } from '../../engine/scheduler';
import type { PdfIndexResult, Section } from '../../types/advising';
import { ManualBuilderStep } from '../ManualBuilderStep';

afterEach(cleanup);

function makeSection(
  courseCode: string,
  sectionCode: string,
  startMin: number,
  endMin: number,
  faculty = 'TBA',
): Section {
  return {
    id: `${courseCode}-${sectionCode}`,
    courseCode,
    courseTitle: `${courseCode} Title`,
    sectionCode,
    faculty,
    meetings: [{ day: 'Sun', startMin, endMin, room: 'NAC301', kind: 'lecture' }],
  };
}

const CSE115_1 = makeSection('CSE115', '01', 510, 600, 'Dr. A');
const CSE115_2 = makeSection('CSE115', '02', 630, 720, 'Dr. B');
const MAT120_1 = makeSection('MAT120', '01', 510, 600, 'Dr. C');
const MAT120_2 = makeSection('MAT120', '02', 750, 840, 'Dr. D');

const DEFAULT_INDEX: PdfIndexResult = {
  fileName: 'test.pdf',
  pageCount: 1,
  totalSectionsScanned: 4,
  courses: [
    {
      code: 'CSE115',
      title: 'Programming I',
      sectionCount: 2,
      faculties: ['Dr. A', 'Dr. B'],
      hasFacultyData: true,
    },
    {
      code: 'MAT120',
      title: 'Calculus II',
      sectionCount: 2,
      faculties: ['Dr. C', 'Dr. D'],
      hasFacultyData: true,
    },
  ],
  hasFacultyData: true,
  detectedConvention: 'south-asian',
  warnings: [],
  sampleRows: [],
};

const DEFAULT_SECTIONS_BY_COURSE: Record<string, Section[]> = {
  CSE115: [CSE115_1, CSE115_2],
  MAT120: [MAT120_1, MAT120_2],
};

interface HarnessProps {
  indexResult?: PdfIndexResult;
  sectionsByCourse?: Record<string, Section[]>;
  initialSelected?: Section[];
  initialFullIds?: string[];
}

function ManualBuilderHarness({
  indexResult = DEFAULT_INDEX,
  sectionsByCourse = DEFAULT_SECTIONS_BY_COURSE,
  initialSelected = [],
  initialFullIds = [],
}: HarnessProps) {
  const [selected, setSelected] = useState<Section[]>(initialSelected);
  const [fullIds, setFullIds] = useState<string[]>(initialFullIds);

  const handleToggleSection = (section: Section) => {
    setSelected((prev) => {
      if (prev.some((s) => s.id === section.id)) {
        return prev.filter((s) => s.id !== section.id);
      }
      if (fullIds.includes(section.id)) {
        return prev;
      }
      for (const other of prev) {
        if (other.courseCode !== section.courseCode && sectionsConflict(section, other)) {
          return prev;
        }
      }
      return [...prev.filter((s) => s.courseCode !== section.courseCode), section].sort((a, b) =>
        a.courseCode.localeCompare(b.courseCode),
      );
    });
  };

  const handleToggleFullSection = (section: Section) => {
    setFullIds((prev) =>
      prev.includes(section.id) ? prev.filter((id) => id !== section.id) : [...prev, section.id],
    );
    setSelected((prev) =>
      prev.some((s) => s.id === section.id) ? prev.filter((s) => s.id !== section.id) : prev,
    );
  };

  return (
    <ManualBuilderStep
      indexResult={indexResult}
      sectionsByCourse={sectionsByCourse}
      selectedSections={selected}
      fullSectionIds={fullIds}
      hasFacultyData={indexResult.hasFacultyData}
      onToggleSection={handleToggleSection}
      onToggleFullSection={handleToggleFullSection}
      onClearFullSections={() => setFullIds([])}
      onClearAll={() => setSelected([])}
      onCopyText={vi.fn(async () => {})}
      onDownloadIcs={vi.fn()}
    />
  );
}

describe('ManualBuilderStep full section toggles', () => {
  it('marks an open section full, disables selection, updates counts, and shows reset button', () => {
    render(<ManualBuilderHarness />);

    expect(screen.queryByRole('button', { name: /Reset \d+ full/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /CSE115/i }));

    const sec1Button = screen.getByRole('button', { name: /Sec 01/i });
    const fullToggle = screen.getByRole('button', { name: 'Full, CSE115 section 01' });

    expect(sec1Button.hasAttribute('disabled')).toBe(false);
    expect(fullToggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(fullToggle);

    expect(sec1Button.hasAttribute('disabled')).toBe(true);
    expect(fullToggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('1/2 open')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset 1 full' })).toBeTruthy();
  });

  it('reopens a section when clicking its Full toggle again and hides the reset button', () => {
    render(<ManualBuilderHarness />);

    fireEvent.click(screen.getByRole('button', { name: /CSE115/i }));
    const fullToggle = screen.getByRole('button', { name: 'Full, CSE115 section 01' });
    fireEvent.click(fullToggle);

    expect(screen.getByRole('button', { name: 'Reset 1 full' })).toBeTruthy();

    fireEvent.click(fullToggle);

    const sec1Button = screen.getByRole('button', { name: /Sec 01/i });
    expect(sec1Button.hasAttribute('disabled')).toBe(false);
    expect(fullToggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: /Reset \d+ full/i })).toBeNull();
  });

  it('removes an added course when marked full and expands that course even if filtered out by search', () => {
    render(<ManualBuilderHarness initialSelected={[CSE115_1]} />);

    const catalog = screen.getByRole('complementary', { name: 'Course catalog' });
    const searchInput = screen.getByPlaceholderText('Search course, title, or faculty');
    fireEvent.change(searchInput, { target: { value: 'MAT120' } });

    expect(within(catalog).queryByRole('button', { name: /CSE115 Programming I/i })).toBeNull();

    const addedFullButton = screen.getByRole('button', {
      name: 'Full, mark CSE115 section 01 full',
    });
    fireEvent.click(addedFullButton);

    expect(screen.getByText('No classes added yet')).toBeTruthy();
    expect((searchInput as HTMLInputElement).value).toBe('CSE115');

    const cseToggle = within(catalog).getByRole('button', { name: /CSE115 Programming I/i });
    expect(cseToggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(catalog).getByRole('button', { name: /Sec 01/i }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(
      within(catalog).getByRole('button', { name: 'Full, CSE115 section 01' }).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
  });

  it('clears all full marks when clicking Reset N full', () => {
    render(<ManualBuilderHarness initialFullIds={[CSE115_1.id, MAT120_2.id]} />);

    const resetBtn = screen.getByRole('button', { name: 'Reset 2 full' });
    fireEvent.click(resetBtn);

    expect(screen.queryByRole('button', { name: /Reset \d+ full/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /CSE115/i }));
    expect(screen.getByRole('button', { name: /Sec 01/i }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Full, CSE115 section 01' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('keeps the Full toggle enabled on clashing sections and updates fit count', () => {
    render(<ManualBuilderHarness initialSelected={[CSE115_1]} />);

    const catalog = screen.getByRole('complementary', { name: 'Course catalog' });
    fireEvent.click(within(catalog).getByRole('button', { name: /MAT120/i }));

    const mat1Button = within(catalog).getByRole('button', { name: /Sec 01 Dr\. C/i });
    const mat1FullToggle = within(catalog).getByRole('button', {
      name: 'Full, MAT120 section 01',
    });
    const mat2FullToggle = within(catalog).getByRole('button', {
      name: 'Full, MAT120 section 02',
    });

    expect(mat1Button.hasAttribute('disabled')).toBe(true);
    expect(within(catalog).getByText(/Clashes with CSE115\.01/i)).toBeTruthy();
    expect(mat1FullToggle.hasAttribute('disabled')).toBe(false);
    expect(within(catalog).getByText('1/2 fit')).toBeTruthy();

    fireEvent.click(mat1FullToggle);
    expect(mat1FullToggle.getAttribute('aria-pressed')).toBe('true');
    expect(within(catalog).queryByText(/Clashes with CSE115\.01/i)).toBeNull();
    expect(within(catalog).getByText('1/2 fit')).toBeTruthy();

    fireEvent.click(mat2FullToggle);
    expect(within(catalog).getByText('0/2 fit')).toBeTruthy();
  });
});
