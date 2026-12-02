'use client';

import {
  createDashboard,
  isNarrowed,
  updateDashboard,
  viewProblem,
  type CardSize,
  type CatalogueWidget,
  type DashboardSetup,
  type DashboardView,
  type PlacedCard,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { WidgetFilters, type Filters } from '@/components/widgets/widget-filters';
import { api } from '@/lib/api';
import { queryKeys, useProductLines } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** What a card is called on the set-up pages: its own name, or its widget's. */
export function useCardName() {
  const t = useTranslations('widgets');
  return (card: Pick<PlacedCard, 'widget' | 'title'>) => card.title ?? t(`names.${card.widget}`);
}

/**
 * What a card is narrowed to, in words: its tab, and each filter's value as people read it in the
 * panel ("Spine", "Off track"). Empty for a card that shows its whole widget.
 */
export function useNarrowing() {
  const t = useTranslations('widgets');
  const tTask = useTranslations('tasks');
  const tHealth = useTranslations('health');
  const lines = useProductLines();
  return (card: Pick<PlacedCard, 'tab' | 'filters'>): string[] => [
    ...(card.tab ? [t(`tabs.${card.tab}` as never)] : []),
    ...Object.entries(card.filters ?? {}).map(([name, value]) => {
      if (name === 'line') return lines.data?.find((l) => l.code === value)?.name ?? value;
      if (name === 'stage') return t('stageOf', { stage: Number(value) });
      if (name === 'health') return tHealth(value as never);
      if (name === 'due') return t(`filters.dueOptions.${value}` as never);
      if (name === 'kind') return tTask(`kind.${value}` as never);
      return value;
    }),
  ];
}

/** The card being made: one of COAL's subjects, what it is narrowed to, its size and its name. */
interface Making {
  widget: string;
  size: CardSize;
  tab: string;
  filters: Filters;
  title: string;
}

/** An id no other card of the view has: the widget's key, numbered when the widget is there twice. */
function newCardId(cards: PlacedCard[], widget: string): string {
  const taken = new Set(cards.map((c) => c.id));
  if (!taken.has(widget)) return widget;
  let n = 2;
  while (taken.has(`${widget}-${n}`)) n += 1;
  return `${widget}-${n}`;
}

const toggled = (list: string[], key: string) =>
  list.includes(key) ? list.filter((x) => x !== key) : [...list, key];

/**
 * Adds or changes a Dashboard (docs/dashboard-views.md#the-dashboards-page): its name, the roles
 * that get it, and its cards in order. Saving asks first and says how many people it changes,
 * because they see it at once (P107).
 */
export function DashboardViewDialog({
  view,
  setup,
  onClose,
}: {
  /** The view to change, or null to add one. */
  view: DashboardView | null;
  setup: DashboardSetup;
  onClose: () => void;
}) {
  const t = useTranslations('setup.dashboards');
  const tConfirm = useTranslations('confirm.dashboardView');
  const tWidgets = useTranslations('widgets');
  const id = useId();
  const queryClient = useQueryClient();
  const cardName = useCardName();
  const narrowing = useNarrowing();
  const widgetOf = (key: string) => setup.widgets.find((w) => w.key === key) as CatalogueWidget;
  const pinned = setup.widgets.filter((w) => w.pinned);

  const [name, setName] = useState(view?.name ?? '');
  const [roles, setRoles] = useState<string[]>(view?.roles ?? []);
  const [cards, setCards] = useState<PlacedCard[]>(
    // A new Dashboard starts with the card every Dashboard has.
    view?.cards ?? pinned.map((w) => ({ id: w.key, widget: w.key, size: w.sizes[0] as CardSize })),
  );
  const [making, setMaking] = useState<Making | null>(null);
  const [confirming, setConfirming] = useState<'save' | 'remove' | null>(null);

  const done = async () => {
    // The admin sees no Dashboard of their own: only the set-up list is fetched again.
    await queryClient.invalidateQueries({ queryKey: queryKeys.dashboards });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), cards, ...(view?.isDefault ? {} : { roles }) };
      return view
        ? api(updateDashboard, { params: { id: view.id }, body })
        : api(createDashboard, { body: { ...body, roles } });
    },
    onSuccess: done,
    onError: () => setConfirming(null),
  });
  const remove = useMutation({
    mutationFn: () =>
      api(updateDashboard, { params: { id: (view as DashboardView).id }, body: { retired: true } }),
    onSuccess: done,
    onError: () => setConfirming(null),
  });

  const move = (index: number, by: -1 | 1) =>
    setCards((all) => {
      const next = [...all];
      const [card] = next.splice(index, 1);
      next.splice(index + by, 0, card as PlacedCard);
      return next;
    });
  const startMaking = (key: string) =>
    setMaking(
      key
        ? { widget: key, size: widgetOf(key).sizes[0] as CardSize, tab: '', filters: {}, title: '' }
        : null,
    );
  // The card as it would be added: only what was set, so a whole widget stays a plain card.
  const madeCard = (m: Making, all: PlacedCard[]): PlacedCard => {
    const widget = widgetOf(m.widget);
    const filters = Object.fromEntries(Object.entries(m.filters).filter(([, value]) => value));
    return {
      id: newCardId(all, widget.key),
      widget: widget.key,
      size: m.size,
      ...(m.title.trim() && { title: m.title.trim() }),
      ...(m.tab && { tab: m.tab }),
      ...(Object.keys(filters).length > 0 && { filters }),
    };
  };
  const draft = making ? madeCard(making, cards) : null;
  // A card that shows only part of a widget needs a name that says what it shows.
  const needsName = !!draft && isNarrowed(draft) && !draft.title;
  const add = () => {
    if (!making || needsName) return;
    setCards((all) => [...all, madeCard(making, all)]);
    setMaking(null);
  };

  // The view every other role has now, to say where a role comes from when it is ticked.
  const viewOfRole = (key: string) =>
    setup.views.find((v) => !v.retired && v.id !== view?.id && v.roles.includes(key));
  const people = view?.isDefault
    ? view.people
    : setup.roles.filter((r) => roles.includes(r.key)).reduce((sum, r) => sum + r.people, 0);
  const ready = name.trim().length >= 2 && viewProblem(cards) === null;
  // The first card that may move: the ones before it are on every Dashboard, first.
  const firstFree = pinned.length;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">
          {view ? t('changeTitle', { name: view.name }) : t('addTitle')}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('help')}</DialogDescription>
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) setConfirming('save');
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={`${id}-name`}>{t('fieldName')}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('fieldRoles')}</legend>
            {view?.isDefault ? (
              <p className="well p-3.5 text-sm text-muted-foreground">{t('rolesDefault')}</p>
            ) : (
              <div className="well grid max-h-56 gap-1.5 overflow-y-auto p-3.5 sm:grid-cols-2">
                {setup.roles.map((role) => {
                  const from = viewOfRole(role.key);
                  return (
                    <label key={role.key} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="roles"
                        className="mt-0.5 size-4"
                        checked={roles.includes(role.key)}
                        onChange={() => setRoles((all) => toggled(all, role.key))}
                      />
                      <span className="grid">
                        <span>{t('role', { name: role.name, people: role.people })}</span>
                        {from && (
                          <span className="text-xs text-muted-foreground">
                            {t('roleNow', { name: from.name })}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('fieldCards')}</legend>
            <ol className="well grid gap-2 p-3">
              {cards.map((card, index) => {
                const widget = widgetOf(card.widget);
                const fixed = widget.pinned;
                return (
                  <li
                    key={card.id}
                    className="inlay flex flex-wrap items-center gap-2 p-2.5 pl-3.5"
                  >
                    <span className="min-w-0 flex-1 text-sm font-medium">
                      {cardName(card)}
                      {fixed && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {t('cardPinned')}
                        </span>
                      )}
                      {isNarrowed(card) && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {t('cardOf', {
                            widget: cardName({ widget: card.widget }),
                            narrowing: narrowing(card).join(' · '),
                          })}
                        </span>
                      )}
                    </span>
                    {widget.sizes.length > 1 && (
                      <select
                        aria-label={t('sizeOf', { name: cardName(card) })}
                        className={cn(selectClass, 'h-9 w-auto')}
                        value={card.size}
                        onChange={(e) =>
                          setCards((all) =>
                            all.map((c, i) =>
                              i === index ? { ...c, size: e.target.value as CardSize } : c,
                            ),
                          )
                        }
                      >
                        {widget.sizes.map((size) => (
                          <option key={size} value={size}>
                            {t(`size.${size}`)}
                          </option>
                        ))}
                      </select>
                    )}
                    {!fixed && (
                      <span className="flex">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('moveUp', { name: cardName(card) })}
                          title={t('moveUp', { name: cardName(card) })}
                          disabled={index <= firstFree}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('moveDown', { name: cardName(card) })}
                          title={t('moveDown', { name: cardName(card) })}
                          disabled={index === cards.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('takeCardOff', { name: cardName(card) })}
                          title={t('takeCardOff', { name: cardName(card) })}
                          onClick={() => setCards((all) => all.filter((_, i) => i !== index))}
                        >
                          <X aria-hidden />
                        </Button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="well grid gap-3 p-3.5">
              <div className="grid gap-2">
                <Label htmlFor={`${id}-add`}>{t('addCard')}</Label>
                <select
                  id={`${id}-add`}
                  className={selectClass}
                  value={making?.widget ?? ''}
                  onChange={(e) => startMaking(e.target.value)}
                >
                  <option value="">{t('pickCard')}</option>
                  {setup.widgets
                    .filter((w) => !w.pinned)
                    .map((w) => (
                      <option key={w.key} value={w.key}>
                        {cardName({ widget: w.key })}
                      </option>
                    ))}
                </select>
              </div>
              {making && (
                <div className="inlay grid gap-4 p-3.5">
                  {(widgetOf(making.widget).tabs.length > 0 ||
                    widgetOf(making.widget).filters.length > 0) && (
                    <div className="grid gap-2">
                      <p className="text-sm font-medium">{t('narrow')}</p>
                      <p className="text-xs text-muted-foreground">{t('narrowHelp')}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        {widgetOf(making.widget).tabs.length > 0 && (
                          <div className="grid w-40 gap-1">
                            <Label htmlFor={`${id}-tab`} className="text-xs text-muted-foreground">
                              {t('fieldTab')}
                            </Label>
                            <select
                              id={`${id}-tab`}
                              className={selectClass}
                              value={making.tab}
                              onChange={(e) => setMaking({ ...making, tab: e.target.value })}
                            >
                              <option value="">{t('tabAll')}</option>
                              {widgetOf(making.widget).tabs.map((tab) => (
                                <option key={tab} value={tab}>
                                  {tWidgets(`tabs.${tab}` as never)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <WidgetFilters
                          info={{ filters: widgetOf(making.widget).filters }}
                          filters={making.filters}
                          onChange={(filters) => setMaking({ ...making, filters })}
                        />
                      </div>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                    <div className="grid gap-2">
                      <Label htmlFor={`${id}-title`}>{t('fieldCardName')}</Label>
                      <Input
                        id={`${id}-title`}
                        value={making.title}
                        maxLength={60}
                        placeholder={cardName({ widget: making.widget as PlacedCard['widget'] })}
                        onChange={(e) => setMaking({ ...making, title: e.target.value })}
                      />
                    </div>
                    {widgetOf(making.widget).sizes.length > 1 && (
                      <div className="grid gap-2">
                        <Label htmlFor={`${id}-size`}>{t('fieldSize')}</Label>
                        <select
                          id={`${id}-size`}
                          className={selectClass}
                          value={making.size}
                          onChange={(e) =>
                            setMaking({ ...making, size: e.target.value as CardSize })
                          }
                        >
                          {widgetOf(making.widget).sizes.map((size) => (
                            <option key={size} value={size}>
                              {t(`size.${size}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  {needsName && <p className="text-xs text-muted-foreground">{t('nameNeeded')}</p>}
                  {widgetOf(making.widget).audience === 'has_people_below' && (
                    <p className="text-xs text-muted-foreground">{t('audienceNote')}</p>
                  )}
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" disabled={needsName} onClick={add}>
                      <Plus aria-hidden />
                      {t('addCardYes')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setMaking(null)}>
                      {t('cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </fieldset>

          <ProblemMessage error={save.error ?? remove.error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!ready || save.isPending}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            {view && !view.isDefault && (
              <Button
                type="button"
                variant="ghost"
                className="ml-auto text-bad-foreground"
                onClick={() => setConfirming('remove')}
              >
                {t('takeOff')}
              </Button>
            )}
          </div>
        </form>
        <ConfirmDialog
          open={confirming === 'save'}
          onOpenChange={(open) => !open && setConfirming(null)}
          title={tConfirm('saveTitle', { name: name.trim() })}
          text={tConfirm('saveText', { people })}
          confirmLabel={tConfirm('saveYes')}
          pending={save.isPending}
          onConfirm={() => save.mutate()}
        />
        <ConfirmDialog
          open={confirming === 'remove'}
          onOpenChange={(open) => !open && setConfirming(null)}
          title={tConfirm('removeTitle', { name: view?.name ?? '' })}
          text={tConfirm('removeText', { people: view?.people ?? 0 })}
          confirmLabel={tConfirm('removeYes')}
          destructive
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
      </DialogContent>
    </Dialog>
  );
}
