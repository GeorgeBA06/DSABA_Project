import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../core/api';
import { allRows } from '../core/data';
import { useAuth } from '../core/auth';
import { formatDate, formatDecimal, label } from '../core/navigation';
import { Empty, ErrorBanner, Icon, Loading, SecondaryButton } from '../ui/Shared';
import { workUrl, type OperationsSummary, type WorkItem } from './analytics/Operations';
import { AppLink, currentUrl, dateTime, url, useRead, type Go } from './analytics/shared';
import './dashboard.css';

const pendingTypes = [
  ['ASSESSMENT', 'Экспертная оценка'],
  ['CONTRACT', 'Редакция договора'],
  ['CORRECTION', 'Исправление факта'],
  ['ORDER', 'Редакция заказа'],
  ['RETURN', 'Возврат'],
  ['STATUS_REQUEST', 'Смена статуса'],
] as const;
const loadUnits = (path: string) =>
  allRows(path).then((rows) => new Map(rows.map((row) => [String(row.code), String(row.name)])));

function FullText({ text, children }: { text: string; children: ReactNode }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const close = () => setPosition(undefined);
  function show() {
    const box = anchor.current?.getBoundingClientRect();
    if (box)
      setPosition({
        left: Math.max(8, Math.min(box.left, window.innerWidth - 328)),
        top: box.top - 8,
      });
  }
  useEffect(() => {
    if (!position) return;
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [position]);
  return (
    <span
      ref={anchor}
      className="dashboard-fulltext"
      tabIndex={typeof children === 'string' ? 0 : undefined}
      aria-describedby={position ? id : undefined}
      onFocus={show}
      onBlur={close}
      onMouseEnter={show}
      onMouseLeave={close}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      {children}
      {position &&
        createPortal(
          <span role="tooltip" id={id} className="dashboard-tooltip" style={position}>
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

function OverdueTable({
  rows,
  units,
  go,
}: {
  rows: WorkItem[];
  units?: Map<string, string>;
  go: Go;
}) {
  if (!rows.length) return <Empty description="Нет просроченных обязательств." />;
  return (
    <div className="table-scroll dashboard-table-wrap">
      <table className="dashboard-table">
        <colgroup>
          <col className="dashboard-col-order" />
          <col className="dashboard-col-supplier" />
          <col className="dashboard-col-state" />
          <col className="dashboard-col-date" />
          <col className="dashboard-col-quantity" />
          <col className="dashboard-col-days" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Заказ / товар / сегмент</th>
            <th scope="col">Поставщик</th>
            <th scope="col">Статус</th>
            <th scope="col">Срок исполнения</th>
            <th scope="col">Остаток</th>
            <th scope="col">Дней просрочки</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const parts = row.title.split(' · ');
            const segment = parts.at(-1);
            // OperationsSql appends segment_key as the last field. A UUID is kept in the tooltip.
            const title =
              segment && /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment)
                ? parts.slice(0, -1).join(' · ')
                : row.title;
            const unit = row.unit ? (units?.get(row.unit) ?? row.unit) : '';
            const unitLabel = unit.toLocaleLowerCase('ru') === 'штука' ? 'шт.' : unit;
            return (
              <tr key={row.id}>
                <th scope="row">
                  <FullText text={row.title}>
                    <AppLink go={go} to={url('/orders/' + row.orderId, { back: currentUrl() })}>
                      {title}
                    </AppLink>
                  </FullText>
                </th>
                <td>
                  <FullText text={row.supplier ?? '—'}>{row.supplier ?? '—'}</FullText>
                </td>
                <td>
                  <span className="dashboard-state">{label(row.state)}</span>
                </td>
                <td className="dashboard-nowrap">{formatDate(row.dueOn)}</td>
                <td className="dashboard-nowrap">
                  <FullText
                    text={
                      row.unit
                        ? 'Единица измерения · ' + unit + ' (код ' + row.unit + ')'
                        : 'Единица измерения не указана'
                    }
                  >
                    {formatDecimal(row.remaining, 3) + (unitLabel ? ' ' + unitLabel : '')}
                  </FullText>
                </td>
                <td>
                  <span
                    className={
                      'dashboard-days' + ((row.daysLate ?? 0) > 0 ? ' dashboard-days-late' : '')
                    }
                  >
                    {row.daysLate ?? '—'}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function BusinessDashboard({ go, onRefresh }: { go: Go; onRefresh?: () => void }) {
  const { current } = useAuth();
  const [summary, setSummary] = useState<OperationsSummary>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const units = useRead('/catalog/units', loadUnits);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    api
      .get<OperationsSummary>('/analytics/operations')
      .then(
        (data) => {
          if (active) setSummary(data);
        },
        (failure: unknown) => {
          if (active) setError(failure);
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [version]);
  function refresh() {
    if (loading) return;
    setVersion((value) => value + 1);
    units.retry();
    onRefresh?.();
  }
  const states = Object.entries(summary?.orderStates ?? {});
  const maximum = Math.max(0, ...states.map(([, count]) => count));
  const total = states.reduce((sum, [, count]) => sum + count, 0);
  const metrics = summary
    ? [
        {
          title: 'Активные поставщики',
          count: summary.activeSuppliers,
          icon: 'users',
          kind: 'SUPPLIERS',
        },
        {
          title: 'Заказы в исполнении',
          count: summary.runningOrders,
          icon: 'package',
          kind: 'ORDERS',
          note: 'Согласованные и в работе',
          filter: 'RUNNING',
        },
        {
          title: 'Просроченные обязательства',
          count: summary.overdue,
          icon: 'clock',
          kind: 'OVERDUE',
        },
        { title: 'Открытые претензии', count: summary.openClaims, icon: 'message', kind: 'CLAIMS' },
      ]
    : [];
  const attention = summary
    ? [
        { title: 'Документы на согласовании', count: summary.pending, target: workUrl('PENDING') },
        {
          title: 'Непроверенные поступления',
          count: summary.uninspected,
          target: workUrl('UNINSPECTED'),
        },
        { title: 'Просроченные обязательства', count: summary.overdue, target: workUrl('OVERDUE') },
        { title: 'Открытые претензии', count: summary.openClaims, target: workUrl('CLAIMS') },
        ...pendingTypes.map(([type, title]) => ({
          title,
          count: summary.pendingTypes[type] ?? 0,
          target: workUrl('PENDING', undefined, type),
        })),
      ]
    : [];
  return (
    <div className="business-dashboard">
      <header className="dashboard-header">
        <div>
          <h1>Главная</h1>
          <p>
            Здравствуйте, {current?.user.displayName || 'сотрудник'}. Краткий обзор закупочной
            деятельности.
          </p>
        </div>
        <div className="dashboard-header-actions">
          {summary && (
            <div className="dashboard-date">
              <Icon name="calendar" size={19} />
              <span>
                Бизнес-дата <strong>{formatDate(summary.businessDate)}</strong>
                <small>Данные на {dateTime(summary.loadedAt)}</small>
              </span>
            </div>
          )}
          <SecondaryButton disabled={loading} onClick={refresh}>
            <Icon name="refresh" size={18} />
            {loading ? 'Обновление…' : 'Обновить'}
          </SecondaryButton>
        </div>
      </header>
      <ErrorBanner error={error} onRetry={refresh} />
      {loading && !summary && <Loading />}
      {summary && (
        <div aria-busy={loading}>
          {loading && (
            <span role="status" className="dashboard-refresh-status">
              Обновление данных…
            </span>
          )}
          <div className="dashboard-kpis">
            {metrics.map((metric) => (
              <button
                className="dashboard-kpi"
                type="button"
                key={metric.kind}
                onClick={() => go(workUrl(metric.kind, undefined, metric.filter))}
              >
                <Icon name={metric.icon} size={26} />
                <div>
                  <span>{metric.title}</span>
                  <strong>{metric.count}</strong>
                  {metric.note && <small>{metric.note}</small>}
                </div>
              </button>
            ))}
          </div>
          <div className="dashboard-middle">
            <section className="dashboard-card">
              <h2>
                <Icon name="chart" size={22} />
                Заказы по статусам
              </h2>
              <ul className="dashboard-statuses">
                {states.map(([state, count]) => (
                  <li key={state}>
                    <a
                      href={workUrl('ORDERS', undefined, state)}
                      onClick={(event) => {
                        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                          return;
                        event.preventDefault();
                        go(workUrl('ORDERS', undefined, state));
                      }}
                    >
                      <span>{label(state)}</span>
                      <span className="dashboard-bar" aria-hidden="true">
                        <span style={{ width: maximum ? (100 * count) / maximum + '%' : '0%' }} />
                      </span>
                      <strong>{count}</strong>
                      <small>({total ? Math.round((100 * count) / total) : 0}%)</small>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
            <section className="dashboard-card">
              <h2>
                <Icon name="file" size={22} />
                Требуют внимания
              </h2>
              <ul className="dashboard-attention">
                {attention.map((entry) => (
                  <li key={entry.title}>
                    <AppLink go={go} to={entry.target}>
                      <span>{entry.title}</span>
                      <strong>{entry.count}</strong>
                      <span className="dashboard-chevron" aria-hidden="true">
                        ›
                      </span>
                    </AppLink>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <section className="dashboard-card dashboard-obligations">
            <h2>
              <Icon name="repeat" size={22} />
              Проблемные обязательства
            </h2>
            <OverdueTable rows={summary.urgent} units={units.data} go={go} />
            {Boolean(units.error) && (
              <p className="dashboard-unit-warning">
                Названия единиц временно недоступны. Показаны сохранённые коды.{' '}
                <button type="button" onClick={units.retry}>
                  Повторить
                </button>
              </p>
            )}
            {summary.overdue > summary.urgent.length && (
              <AppLink go={go} to={workUrl('OVERDUE')}>
                Открыть полный список
              </AppLink>
            )}
          </section>
        </div>
      )}
      <section className="dashboard-card dashboard-quick">
        <h2>
          <Icon name="lightning" size={22} />
          Быстрые действия
        </h2>
        <div>
          {[
            ['Новый поставщик', '/suppliers/new', 'users'],
            ['Создать заказ', '/orders/new', 'basket'],
            ['Отчёт поставщиков', '/reports', 'chart'],
            ['Открыть аналитику', '/analytics', 'arrow'],
          ].map(([title, path, icon]) => (
            <SecondaryButton key={path} onClick={() => go(path)}>
              <Icon name={icon} size={19} />
              {title}
            </SecondaryButton>
          ))}
        </div>
      </section>
    </div>
  );
}
