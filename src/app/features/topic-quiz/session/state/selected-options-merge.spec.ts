import { SelectedOption } from '@shared/models';

import { mergeSelectedOptions } from './selected-options-merge';

const O = (id: number, text: string, extra: Partial<SelectedOption> = {}): SelectedOption =>
  ({ optionId: id, text, displayIndex: id, selected: true, ...extra }) as SelectedOption;
const texts = (l: SelectedOption[]) => l.map((o) => `${o.optionId}:${o.text}:${o.selected}`);

describe('mergeSelectedOptions (pure; the order of trust)', () => {
  it('the durable copy wins; the backup and the live map are not consulted while it has entries', () => {
    expect(texts(mergeSelectedOptions({ stored: [O(1, 'stored')], history: [], backup: [O(3, 'backup')], live: [O(2, 'live')] }))).toEqual(['1:stored:true']);
  });

  it('history entries that were highlighted AND showed their icon join as selected:false, never twice, and others are skipped', () => {
    const out = mergeSelectedOptions({
      stored: [O(1, 'stored')],
      history: [
        O(1, 'stored', { highlight: true, showIcon: true }),
        O(2, 'earlier', { highlight: true, showIcon: true }),
        O(3, 'no icon', { highlight: true, showIcon: false }),
        O(4, 'not lit', { highlight: false, showIcon: true }),
        { optionId: null, text: 'no id', highlight: true, showIcon: true } as any
      ],
      backup: [],
      live: []
    });
    expect(texts(out)).toEqual(['1:stored:true', '2:earlier:false']);
  });

  it('an empty stored array still lets the history in, but then falls back to the backup and live map when nothing merged', () => {
    expect(texts(mergeSelectedOptions({ stored: [], history: [O(2, 'h', { highlight: true, showIcon: true })], backup: [O(9, 'b')], live: [] }))).toEqual(['2:h:false']);
    expect(texts(mergeSelectedOptions({ stored: [], history: [], backup: [O(9, 'b')], live: [] }))).toEqual(['9:b:true']);
  });

  it('nothing stored: the backup first, the live map OVERRIDES the same key; history is ignored', () => {
    expect(
      texts(mergeSelectedOptions({ stored: null, history: [O(7, 'h', { highlight: true, showIcon: true })], backup: [O(1, 'old'), O(2, 'only backup')], live: [O(1, 'live')] }))
    ).toEqual(['1:live:true', '2:only backup:true']);
  });

  it('the key is option id + display index (falling back to index, then -1)', () => {
    const out = mergeSelectedOptions({ stored: [{ optionId: 1, index: 4, text: 'a' }, { optionId: 1, index: 5, text: 'b' }, { optionId: 1, text: 'c' }, { optionId: 1, text: 'd' }], history: [], backup: [], live: [] });
    expect(out.map((o: any) => o.text)).toEqual(['a', 'b', 'd']);
  });
});
