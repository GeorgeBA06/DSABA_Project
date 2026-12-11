import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { api } from '../../core/api';
import { allRows } from '../../core/data';
import { label } from '../../core/navigation';
import { Badge, Empty, ErrorBanner, Loading } from '../../ui/Shared';

export type Go = (url: string) => void;
export type Rating = {
  id: string;
  supplierId: string;
  categoryId: string | null;
  scope: 'OVERALL' | 'CATEGORY';
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  asOfAt: string;
  methodVersion: string;
  state: string;
  band: string | null;
  totalScore: number | null;
  timelinessScore: number | null;
  completenessScore: number | null;
  qualityScore: number | null;
  interactionScore: number | null;
  orderCount: number;
  lineCount: number;
};
export type PortfolioRow = {
  supplierId: string;
  name: string;
  status: string;
  ratingId: string | null;
  state: string | null;
  score: number | null;
  band: string | null;
  calculatedAt: string | null;
  orderCount: number | null;
  lineCount: number | null;
};

export const criteria = [
  {
    code: 'K1',
    title: 'Своевременность',
    score: 'timelinessScore',
    weight: 'timeliness',
    color: '#315daa',
  },
  {
    code: 'K2',
    title: 'Полнота',
    score: 'completenessScore',
    weight: 'completeness',
    color: '#067d76',
  },
  { code: 'K3', title: 'Качество', score: 'qualityScore', weight: 'quality', color: '#79528d' },
  {
    code: 'K4',
    title: 'Взаимодействие',
    score: 'interactionScore',
    weight: 'interaction',
    color: '#a65427',
  },
] as const;

export const bands = [
  { value: 'HIGH', title: 'Высокая', color: '#248052' },
  { value: 'ACCEPTABLE', title: 'Приемлемая', color: '#3865ab' },
  { value: 'ATTENTION', title: 'Требует внимания', color: '#9c620d' },
  { value: 'LOW', title: 'Низкая', color: '#b2404d' },
  { value: 'NONE', title: 'Без итогового балла', color: '#7a8698' },
];

const decimal = new Intl.NumberFormat('ru-BY', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const datetime = new Intl.DateTimeFormat('ru-BY', {
  timeZone: 'Europe/Minsk',
  dateStyle: 'short',
  timeStyle: 'medium',
});
const minskDate = new Intl.DateTimeFormat('ru-BY', {
  timeZone: 'Europe/Minsk',
  dateStyle: 'short',
});
export const chartDate = (timestamp: number) => minskDate.format(new Date(timestamp));
export const scoreText = (value: number | null | undefined) =>
  value == null ? '—' : decimal.format(value);
export const dateTime = (value: string | null | undefined) =>
  value ? datetime.format(new Date(value)) : '—';
export const ratingState = (value: string | null | undefined) =>
  value ? label(value) : 'Расчёта нет';
export const publishedScore = (rating: Rating | undefined) =>
  rating?.state === 'PUBLISHED' ? rating.totalScore : null;

export function url(path: string, params: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') search.set(key, String(value));
  }
  return search.size ? path + '?' + search : path;
}
export const currentUrl = () => window.location.pathname + window.location.search;
export const profileUrl = (id: string, back = currentUrl()) =>
  url('/suppliers/' + id, { tab: 'analytics', back });
export const ratingUrl = (id: string, criterion?: string) =>
  url('/ratings/' + id, { criterion, back: currentUrl() });

export function useFilters() {
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search));
  useEffect(() => {
    const reload = () => setParams(new URLSearchParams(window.location.search));
    window.addEventListener('popstate', reload);
    return () => window.removeEventListener('popstate', reload);
  }, []);
  function update(values: Record<string, string | number | null>) {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(values)) {
      if (value == null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + (next.size ? '?' + next : ''),
    );
    setParams(next);
  }
  return { params, update };
}

export function BackLink({ go, fallback }: { go: Go; fallback: string }) {
  const back = new URLSearchParams(window.location.search).get('back');
  const resolved =
    back?.startsWith('/') && URL.canParse(back, window.location.origin)
      ? new URL(back, window.location.origin)
      : null;
  const target =
    resolved?.origin === window.location.origin ? resolved.pathname + resolved.search : fallback;
  return (
    <AppLink go={go} to={target} appearance="secondary" className="back-action">
      ← Назад
    </AppLink>
  );
}

export function AppLink({
  go,
  to,
  children,
  appearance,
  className = '',
}: {
  go: Go;
  to: string;
  children: ReactNode;
  appearance?: 'primary' | 'secondary';
  className?: string;
}) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return;
    event.preventDefault();
    go(to);
  }
  return (
    <a
      className={appearance ? `btn btn-${appearance} ${className}` : className || 'analytics-link'}
      href={to}
      onClick={follow}
    >
      {children}
    </a>
  );
}

export function useRead<T>(path: string | null, load?: (path: string) => Promise<T>) {
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    request: number;
    data?: T;
    error?: unknown;
  }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    (load ? load(path) : api.get<T>(path)).then(
      (data) => {
        if (active) setResult({ path, request, data });
      },
      (error: unknown) => {
        if (active) setResult({ path, request, error });
      },
    );
    return () => {
      active = false;
    };
  }, [path, request, load]);
  const current = result?.path === path && result.request === request ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: !!path && !current,
    retry: () => setRequest((n) => n + 1),
  };
}

export function ReadState({
  read,
  empty,
}: {
  read: { error: unknown; loading: boolean; retry: () => void };
  empty?: string;
}) {
  if (read.error) return <ErrorBanner error={read.error} onRetry={read.retry} />;
  if (read.loading) return <Loading />;
  return empty ? <Empty description={empty} /> : null;
}

export function ResultBadges({ state, band }: { state?: string | null; band?: string | null }) {
  return (
    <span className="row wrap">
      {state ? <Badge value={state} /> : 'Расчёта нет'}
      {state === 'PUBLISHED' && band && <Badge value={band} />}
    </span>
  );
}

export function Bar({
  value,
  maximum = 100,
  color,
}: {
  value: number | null | undefined;
  maximum?: number;
  color?: string;
}) {
  if (value == null) return <span className="muted">—</span>;
  return (
    <span className="analytics-track" aria-hidden="true">
      <span
        style={{
          width: Math.max(0, Math.min(100, (value / maximum) * 100)) + '%',
          background: color,
        }}
      />
    </span>
  );
}

export function Metric({
  title,
  value,
  note,
  onClick,
}: {
  title: string;
  value: ReactNode;
  note?: ReactNode;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span>{title}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </>
  );
  return onClick ? (
    <button type="button" className="analytics-metric card" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="analytics-metric card">{content}</div>
  );
}

export function Tabs({ go, comparison }: { go: Go; comparison: boolean }) {
  return (
    <nav className="tab-row" aria-label="Аналитика поставщиков">
      <button
        type="button"
        className={'tab' + (!comparison ? ' selected' : '')}
        aria-current={!comparison ? 'page' : undefined}
        onClick={() => go('/analytics')}
      >
        Обзор
      </button>
      <button
        type="button"
        className={'tab' + (comparison ? ' selected' : '')}
        aria-current={comparison ? 'page' : undefined}
        onClick={() => go('/analytics/compare')}
      >
        Сравнение
      </button>
    </nav>
  );
}

export const loadCategories = (path: string) =>
  allRows(path).then((items) =>
    items.map((item) => ({ id: String(item.id), name: String(item.name) })),
  );

export function SupplierTabs({ id, analytics, go }: { id: string; analytics: boolean; go: Go }) {
  const base = '/suppliers/' + id;
  const back = new URLSearchParams(window.location.search).get('back');
  return (
    <nav className="tab-row" aria-label="Карточка поставщика">
      <button
        className={'tab' + (!analytics ? ' selected' : '')}
        aria-current={!analytics ? 'page' : undefined}
        onClick={() => go(url(base, { back }))}
      >
        Сведения
      </button>
      <button
        className={'tab' + (analytics ? ' selected' : '')}
        aria-current={analytics ? 'page' : undefined}
        onClick={() => go(url(base, { tab: 'analytics', back }))}
      >
        Аналитика
      </button>
    </nav>
  );
}
