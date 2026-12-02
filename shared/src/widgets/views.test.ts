import { describe, expect, it } from 'vitest';
import type { PlacedCard } from '../schemas/widgets';
import { WIDGETS, widgetByKey } from './definitions';
import {
  DEFAULT_VIEWS,
  VIEW_OF_ROLE,
  cardProblem,
  defaultViewOf,
  resolveCards,
  viewProblem,
} from './views';

const card = (c: Partial<PlacedCard> & Pick<PlacedCard, 'widget'>): PlacedCard => ({
  id: c.widget,
  size: 'list',
  ...c,
});

describe('the starting views', () => {
  it('are all valid, and open with My work', () => {
    for (const view of DEFAULT_VIEWS) {
      expect(viewProblem(view.cards), view.key).toBeNull();
      expect(view.cards[0]?.widget).toBe('my-work');
    }
  });

  it('give every listed role a view that exists, and everyone else the team view', () => {
    const keys = DEFAULT_VIEWS.map((v) => v.key);
    for (const key of Object.values(VIEW_OF_ROLE)) expect(keys).toContain(key);
    expect(defaultViewOf('vp').key).toBe('leadership');
    expect(defaultViewOf('rd_head').key).toBe('department-head');
    expect(defaultViewOf('design_engineer').key).toBe('team-member');
    expect(defaultViewOf('a role that comes later').key).toBe('team-member');
    expect(defaultViewOf('marketing').cards.map((c) => c.widget)).toEqual(['my-work']);
  });
});

describe('a card', () => {
  it('may only take a size its widget offers', () => {
    expect(cardProblem(card({ widget: 'pipeline', size: 'board' }))).toBeNull();
    expect(cardProblem(card({ widget: 'my-tasks', size: 'board' }))).toBe('size_not_offered');
  });

  it('may only be narrowed by a tab and filters its widget has', () => {
    const named = (c: Parameters<typeof card>[0]) => card({ title: 'A made card', ...c });
    expect(cardProblem(named({ widget: 'delays-risks', tab: 'deviations' }))).toBeNull();
    expect(cardProblem(named({ widget: 'delays-risks', tab: 'done' }))).toBe('tab_not_offered');
    expect(
      cardProblem(named({ widget: 'pipeline', filters: { line: 'SPN', health: 'red' } })),
    ).toBeNull();
    expect(cardProblem(named({ widget: 'my-projects', filters: { line: 'SPN' } }))).toBe(
      'filter_not_offered',
    );
    // A filter takes only the values people can pick in the panel.
    expect(cardProblem(named({ widget: 'pipeline', filters: { health: 'purple' } }))).toBe(
      'filter_value_unknown',
    );
    expect(cardProblem(named({ widget: 'my-tasks', filters: { due: 'overdue' } }))).toBeNull();
    expect(cardProblem(named({ widget: 'my-tasks', filters: { kind: 'chores' } }))).toBe(
      'filter_value_unknown',
    );
  });

  it('that shows only part of its widget has a name of its own', () => {
    const spine = card({ widget: 'pipeline', filters: { line: 'SPN' } });
    expect(cardProblem(spine)).toBe('narrowed_needs_name');
    expect(cardProblem({ ...spine, title: 'Spine projects' })).toBeNull();
    expect(cardProblem(card({ widget: 'my-tasks', tab: 'waiting' }))).toBe('narrowed_needs_name');
    // A whole widget may have its own name too, or keep the widget's.
    expect(cardProblem(card({ widget: 'pipeline', title: 'All of R&D' }))).toBeNull();
  });

  it('never names a project or a step, even where the widget filters by one', () => {
    expect(widgetByKey('my-tasks')?.filters).toContain('project');
    const named = { ...card({ widget: 'my-tasks' }), filters: { project: 'SPN-26-001' } };
    expect(cardProblem(named as PlacedCard)).toBe('filter_not_offered');
  });

  it('of the pinned widget is the same for everyone', () => {
    expect(cardProblem(card({ widget: 'my-work', title: 'Mine' }))).toBe('pinned_as_it_is');
  });
});

describe('a view', () => {
  it('keeps the pinned widget, once and first', () => {
    expect(viewProblem([card({ widget: 'pipeline' })])).toBe('pinned_missing');
    expect(viewProblem([card({ widget: 'pipeline' }), card({ widget: 'my-work' })])).toBe(
      'pinned_missing',
    );
    expect(viewProblem([card({ widget: 'my-work' }), card({ widget: 'pipeline' })])).toBeNull();
  });

  it('has no two cards with one id, but may show a widget twice', () => {
    const spine = card({
      widget: 'pipeline',
      id: 'spine',
      title: 'Spine',
      filters: { line: 'SPN' },
    });
    const trauma = card({
      widget: 'pipeline',
      id: 'trauma',
      title: 'Trauma',
      filters: { line: 'TRM' },
    });
    expect(viewProblem([card({ widget: 'my-work' }), spine, trauma])).toBeNull();
    expect(viewProblem([card({ widget: 'my-work' }), spine, { ...trauma, id: 'spine' }])).toBe(
      'duplicate_card',
    );
  });
});

describe('what one person sees of a view', () => {
  const everyone = () => true;

  it('leaves out a card whose widget has nothing for them', () => {
    const cards = defaultViewOf('design_engineer').cards;
    const shown = resolveCards(cards, (key) => key !== 'team-workload').map((c) => c.widget);
    expect(shown).not.toContain('team-workload');
    expect(resolveCards(cards, everyone).map((c) => c.widget)).toContain('team-workload');
  });

  it('puts the pinned widget first, even where a saved view lost it', () => {
    const shown = resolveCards([card({ widget: 'pipeline' })], everyone);
    expect(shown.map((c) => c.widget)).toEqual(['my-work', 'pipeline']);
  });

  it('skips a card that is no longer valid instead of failing', () => {
    const broken = card({ widget: 'my-tasks', size: 'board' });
    expect(resolveCards([card({ widget: 'my-work' }), broken], everyone)).toHaveLength(1);
  });

  it('has exactly one pinned widget to rely on', () => {
    expect(WIDGETS.filter((w) => w.pinned).map((w) => w.key)).toEqual(['my-work']);
  });
});
