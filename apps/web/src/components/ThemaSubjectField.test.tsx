import { fireEvent, render, screen } from '@testing-library/react';
import { ThemaSubjectField } from './ThemaSubjectField';
import { useI18n } from '../i18n/I18nContext';
import { TestProviders } from '../test/TestProviders';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

vi.mock('./BookContentSuggestionButton', () => ({
  BookContentSuggestionButton: (props: {
    source?: { type: 'BOOK' | 'UPLOAD'; id: string };
    mode: 'subjects' | 'tags';
    value: string[];
    onApply: (next: string[]) => void;
    disabled?: boolean;
    actionLabel?: string;
  }) => <button type="button" aria-label={props.actionLabel} disabled={props.disabled}
    data-mode={props.mode} data-source-type={props.source?.type} data-source-id={props.source?.id}
    data-value={props.value.join(',')} onClick={() => props.onApply([...props.value, 'AKH'])}>AI</button>,
}));

it('keeps the subject tree and forwards real book content context to the suggestion action', () => {
  const onChange = vi.fn();
  render(<TestProviders><ThemaSubjectField value={['PS']} onChange={onChange}
    contentSource={{ type: 'BOOK', id: 'book-1' }} /></TestProviders>);

  expect(screen.getByRole('combobox', { name: '学科分类' })).toBeInTheDocument();
  const action = screen.getByRole('button', { name: '生成分类建议' });
  expect(action).toHaveAttribute('data-mode', 'subjects');
  expect(action).toHaveAttribute('data-source-type', 'BOOK');
  expect(action).toHaveAttribute('data-source-id', 'book-1');
  expect(action).toHaveAttribute('data-value', 'PS');
  fireEvent.click(action);
  expect(onChange).toHaveBeenCalledWith(['PS', 'AKH']);
});

it('keeps the catalog filter as a single-value tree without AI actions', () => {
  render(<TestProviders><ThemaSubjectField filter value={['GL']} onChange={vi.fn()}
    contentSource={{ type: 'BOOK', id: 'book-1' }} /></TestProviders>);

  expect(screen.getByRole('combobox', { name: '学科分类' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '生成分类建议' })).not.toBeInTheDocument();
});

it('disables content suggestions without a content source', () => {
  render(<TestProviders><ThemaSubjectField value={[]} onChange={vi.fn()} /></TestProviders>);

  expect(screen.getByRole('button', { name: '生成分类建议' })).toBeDisabled();
});

it('renders English Thema labels and rebuilds cached trees when switching locale live', async () => {
  function LocaleToggle() {
    const { setLanguage } = useI18n();
    return <button type="button" onClick={() => void setLanguage('en')}>Switch to English</button>;
  }
  render(
    <TestProviders>
      <LocaleToggle />
      <ThemaSubjectField filter value={['UNCLASSIFIED']} onChange={vi.fn()} />
    </TestProviders>,
  );
  expect(screen.getByRole('combobox', { name: '学科分类' })).toBeInTheDocument();
  expect(screen.getByText('未指定学科分类')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  const combobox = await screen.findByRole('combobox', { name: 'Subjects' });
  expect(screen.getByText('Unspecified subject')).toBeInTheDocument();
  fireEvent.mouseDown(combobox);
  expect(await screen.findByText(/Fiction \(F\)/)).toBeInTheDocument();
});

it('matches UNCLASSIFIED when searching zh-CN and en keywords in filter mode', async () => {
  const onZhChange = vi.fn();
  const zhView = render(<TestProviders locale="zh-CN"><ThemaSubjectField filter value={[]} onChange={onZhChange} /></TestProviders>);
  const zhCombobox = screen.getByRole('combobox', { name: '学科分类' });
  fireEvent.mouseDown(zhCombobox);
  fireEvent.change(zhCombobox, { target: { value: '未指定' } });
  const zhOption = await screen.findByText('未指定学科分类');
  expect(zhOption).toBeInTheDocument();

  fireEvent.change(zhCombobox, { target: { value: '未指定学科分类' } });
  expect(await screen.findByText('未指定学科分类')).toBeInTheDocument();

  fireEvent.change(zhCombobox, { target: { value: '未分类' } });
  fireEvent.click(await screen.findByText('未指定学科分类'));
  expect(onZhChange).toHaveBeenCalledWith(['UNCLASSIFIED']);
  zhView.unmount();

  render(<TestProviders locale="en"><ThemaSubjectField filter value={[]} onChange={vi.fn()} /></TestProviders>);
  const enCombobox = screen.getByRole('combobox', { name: 'Subjects' });
  fireEvent.mouseDown(enCombobox);
  for (const term of ['unspecified', 'subject', 'uncategorized', 'unclassified']) {
    fireEvent.change(enCombobox, { target: { value: term } });
    expect(await screen.findByText('Unspecified subject')).toBeInTheDocument();
  }
});
