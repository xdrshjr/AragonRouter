/**
 * WP member-badge: the `kind` contract between the gateway and the console, across the
 * module boundary.
 *
 * `GET /api/me/models` publishes `kind` (`MyModelPublic` in `src/lib/types.ts`); the panel
 * consumes it through a *second* copy of that shape (`MyModelPublic` in
 * `src/components/console/types.ts`). Nothing in the suite tied the two together, so a
 * producer that started writing a third value - or a consumer whose union drifted - would
 * compile, pass, and silently drop the badge. Two things are pinned here:
 *
 *   - the two DTOs describe the same `kind`, at compile time (`npm run typecheck` is the
 *     assertion) and therefore accept the same two literals at runtime;
 *   - "renders unchanged for `upstream`" is proven literally: an explicit `kind: 'upstream'`
 *     row and the same row with the field absent produce byte-identical markup, and turning
 *     that row into a route changes the name cell and the legend and nothing else.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  ME_MODELS_ROUTE_LEGEND,
  MeModelsView,
  ROUTE_KIND_BADGE_SR_TEXT,
  ROUTE_KIND_BADGE_TITLE,
} from '@/components/console/me/MeModelsPanel';
import type {
  MyModelKind,
  MyModelPublic,
  MyModelPublic as ConsoleModel,
  UserTier,
} from '@/components/console/types';
import type { MyModelPublic as GatewayModel } from '@/lib/types';

/** True only when both sides are mutually assignable *and* structurally the same type. */
type Equal<Left, Right> =
  (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;

/** Compile-time assertion: `Expect<Equal<…>>` only instantiates for `true`. */
type Expect<Condition extends true> = Condition;

/** The console vocabulary must be exactly the gateway vocabulary. */
type KindUnionsAgree = Expect<Equal<MyModelKind, NonNullable<GatewayModel['kind']>>>;

/** Both DTOs must keep the field optional: absent is what `upstream` already means. */
type KindFieldAgrees = Expect<Equal<ConsoleModel['kind'], GatewayModel['kind']>>;

/** Kept live so `npm run typecheck` (which does not check unused types) proves both probes. */
const TYPE_PROBES: readonly [KindUnionsAgree, KindFieldAgrees] = [true, true];

/** One plain catalog row, in the shape a pre-routing producer already writes. */
const UPSTREAM_ROW: MyModelPublic = {
  modelId: 'claude-sonnet-4-5',
  displayName: 'Claude Sonnet 4.5',
  provider: 'anthropic',
  note: 'primary',
};

const VIEW_PROPS = {
  loading: false,
  fetching: false,
  error: null,
  onRefresh: () => undefined,
};

function renderRows(models: readonly MyModelPublic[], tier: UserTier = 'standard'): string {
  const view: ReactElement = <MeModelsView {...VIEW_PROPS} models={models} tier={tier} />;
  return renderToStaticMarkup(view);
}

/**
 * The `<td>` contents of the single data row a one-model table renders.
 *
 * The markup is split rather than parsed: the console suite deliberately ships no DOM
 * environment, and the table is five fixed cells.
 */
function dataCells(markup: string): string[] {
  const bodyRow = markup.split('<tr')[2];
  if (bodyRow === undefined) throw new Error('the table rendered no data row');
  return bodyRow
    .split('<td')
    .slice(1)
    .map((cell) => cell.split('</td>')[0] ?? '');
}

describe('member-badge: the two MyModelPublic copies describe the same kind', () => {
  it('agrees on the union and on its optionality (compile-time, kept live here)', () => {
    // The value of this assertion is the `type` probes above it: it fails to compile if the
    // gateway adds a kind the console does not know, or if either side makes the field required.
    expect(TYPE_PROBES).toEqual([true, true]);
  });

  it('accepts both published literals and nothing else', () => {
    const kinds: MyModelKind[] = ['route', 'upstream'];
    expect(kinds).toEqual(['route', 'upstream']);
    // The panel reads the published value, so both literals must be renderable rows.
    for (const kind of kinds) {
      const markup = renderRows([{ ...UPSTREAM_ROW, kind }]);
      expect(markup).toContain(UPSTREAM_ROW.modelId);
      expect(markup).toContain(UPSTREAM_ROW.displayName ?? '');
    }
  });
});

describe('member-badge: an upstream row is byte-for-byte what it was', () => {
  it('renders an explicit upstream kind exactly like an absent one', () => {
    const explicit = renderRows([{ ...UPSTREAM_ROW, kind: 'upstream' }]);
    const absent = renderRows([UPSTREAM_ROW]);
    expect(explicit).toBe(absent);
    expect(explicit).not.toContain(ROUTE_KIND_BADGE_TITLE);
    expect(explicit).not.toContain(ME_MODELS_ROUTE_LEGEND);
  });

  it('changes only the name cell and the legend when the same row becomes a route', () => {
    const upstream = renderRows([UPSTREAM_ROW]);
    const route = renderRows([{ ...UPSTREAM_ROW, kind: 'route' }]);

    // The marker brings its legend along, and the plain list has neither.
    expect(route).toContain(ME_MODELS_ROUTE_LEGEND);
    expect(upstream).not.toContain(ME_MODELS_ROUTE_LEGEND);

    const upstreamCells = dataCells(upstream);
    const routeCells = dataCells(route);
    // Model id, provider, note and the plan badge are the same cells the row had before.
    expect(routeCells).toHaveLength(upstreamCells.length);
    for (const index of [0, 2, 3, 4]) {
      expect(routeCells[index], `cell ${index} moved when the row became a route`).toBe(
        upstreamCells[index],
      );
    }

    // The name cell is the upstream name cell plus the marker appended to it - displayName
    // first, badge second, nothing reordered and nothing lost.
    const plainName = upstreamCells[1] ?? '';
    const routeName = routeCells[1] ?? '';
    expect(routeName.startsWith(plainName)).toBe(true);
    const marker = routeName.slice(plainName.length);
    expect(marker).toContain(ROUTE_KIND_BADGE_TITLE);
    expect(marker).toContain(ROUTE_KIND_BADGE_SR_TEXT);
    expect(marker).not.toContain('<td');
  });
});
