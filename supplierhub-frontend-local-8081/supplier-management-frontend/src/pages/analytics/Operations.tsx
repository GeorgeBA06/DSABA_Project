import { useState } from 'react';
import { api } from '../../core/api';
import { useAuth } from '../../core/auth';
import { formatDate, formatDecimal, label } from '../../core/navigation';
import { ConfirmForm, Empty, PageHeading, Pager, SecondaryButton } from '../../ui/Shared';
import {
  AppLink,
  BackLink,
  Bar,
  currentUrl,
  dateTime,
  Metric,
  profileUrl,
  ReadState,
  url,
  useFilters,
  useRead,
  type Go,
} from './shared';

type WorkItem = {
  id: string;
  orderId: string | null;
  type: string;
  title: string;
  supplier: string | null;
  state: string;
  dueOn: string | null;
  remaining: number | null;
  unit: string | null;
  daysLate: number | null;
  canDecide: boolean;
};
export type OperationsSummary = {
  businessDate: string;
  loadedAt: string;
  activeSuppliers: number;
  runningOrders: number;
  overdue: number;
  openClaims: number;
  pending: number;
  uninspected: number;
  orderStates: Record<string, number>;
  pendingTypes: Record<string, number>;
  urgent: WorkItem[];
};

const types: Record<string, string> = {
  ORDER: 'Редакция заказа',
  CONTRACT: 'Редакция договора',
  STATUS_REQUEST: 'Смена статуса',
  RETURN: 'Возврат',
  CORRECTION: 'Исправление факта',
  ASSESSMENT: 'Экспертная оценка',
};
const lists: Record<string, string> = {
  SUPPLIERS: 'Активные поставщики',
  ORDERS: 'Заказы',
  OVERDUE: 'Просроченные обязательства',
  CLAIMS: 'Открытые претензии',
  PENDING: 'Документы на согласовании',
  UNINSPECTED: 'Непроверенные поступления',
  DELIVERIES: 'Подтверждённые поступления по заказу',
  ACCEPTANCES: 'Подтверждённые приёмки по поступлению',
};
const routes: Record<string, string> = {
  ORDER: '/orders',
  CONTRACT: '/contracts',
  STATUS_REQUEST: '/operations/status-requests',
  RETURN: '/returns',
  CORRECTION: '/corrections',
  ASSESSMENT: '/assessments',
  CLAIM: '/claims',
  DELIVERY: '/deliveries',
  ACCEPTANCE: '/acceptances',
};
const workUrl = (kind: string, supplierId?: string, filter?: string) =>
  url('/operations/work', { kind, supplierId, filter, back: currentUrl() });

export function OperationsMetrics({
  summary,
  supplierId,
  go,
}: {
  summary: OperationsSummary;
  supplierId?: string;
  go: Go;
}) {
  return (
    <div className="analytics-metrics">
      {!supplierId && (
        <Metric
          title={lists.SUPPLIERS}
          value={summary.activeSuppliers}
          onClick={() => go(workUrl('SUPPLIERS'))}
        />
      )}
      <Metric
        title="Заказы в исполнении"
        note="Согласованные и в работе"
        value={summary.runningOrders}
        onClick={() => go(workUrl('ORDERS', supplierId, 'RUNNING'))}
      />
      <Metric
        title={lists.OVERDUE}
        value={summary.overdue}
        onClick={() => go(workUrl('OVERDUE', supplierId))}
      />
      <Metric
        title={lists.CLAIMS}
        value={summary.openClaims}
        onClick={() => go(workUrl('CLAIMS', supplierId))}
      />
    </div>
  );
}

function WorkTable({ rows, kind, go }: { rows: WorkItem[]; kind: string; go: Go }) {
  const linked = kind === 'DELIVERIES' || kind === 'ACCEPTANCES';
  if (!rows.length)
    return (
      <Empty
        description={
          kind === 'OVERDUE' ? 'Нет просроченных обязательств.' : 'В этом списке нет записей.'
        }
      />
    );
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{kind === 'OVERDUE' ? 'Заказ / товар / сегмент' : 'Запись'}</th>
            {kind !== 'SUPPLIERS' && <th scope="col">Поставщик</th>}
            <th scope="col">{kind === 'PENDING' ? 'Решение' : 'Статус'}</th>
            {(linked || kind === 'OVERDUE' || kind === 'CLAIMS') && (
              <th scope="col">
                {linked ? 'Дата документа' : kind === 'CLAIMS' ? 'Срок ответа' : 'Срок исполнения'}
              </th>
            )}
            {kind === 'OVERDUE' && (
              <>
                <th scope="col">Остаток</th>
                <th scope="col">Дней просрочки</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const target =
              row.type === 'SUPPLIER'
                ? profileUrl(row.id)
                : url(routes[row.type] + '/' + (kind === 'OVERDUE' ? row.orderId : row.id), {
                    back: currentUrl(),
                  });
            return (
              <tr key={row.type + row.id}>
                <th scope="row">
                  {kind === 'PENDING' && (
                    <small className="analytics-subtext">{types[row.type]}</small>
                  )}
                  <AppLink go={go} to={target}>
                    {row.title}
                  </AppLink>
                </th>
                {kind !== 'SUPPLIERS' && <td>{row.supplier ?? '—'}</td>}
                <td>
                  {kind === 'PENDING'
                    ? row.canDecide
                      ? 'Открыть для решения'
                      : 'Решение недоступно'
                    : label(row.state)}
                </td>
                {(linked || kind === 'OVERDUE' || kind === 'CLAIMS') && (
                  <td>{formatDate(row.dueOn)}</td>
                )}
                {kind === 'OVERDUE' && (
                  <>
                    <td>
                      {formatDecimal(row.remaining, 3)} {row.unit}
                    </td>
                    <td>{row.daysLate}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function OperationalDashboard({ go }: { go: Go }) {
  const read = useRead<OperationsSummary>('/analytics/operations');
  // The parent remounts this block on refresh.
  if (!read.data) return <ReadState read={read} />;
  const summary = read.data;
  const max = Math.max(1, ...Object.values(summary.orderStates));
  return (
    <>
      <p className="muted">
        Бизнес-дата {formatDate(summary.businessDate)} · данные на {dateTime(summary.loadedAt)}
      </p>
      <OperationsMetrics summary={summary} go={go} />
      <div className="analytics-grid">
        <section className="card analytics-panel">
          <h2>Заказы по статусам</h2>
          <ul className="analytics-bars">
            {Object.entries(summary.orderStates).map(([state, count]) => (
              <li key={state}>
                <AppLink go={go} to={workUrl('ORDERS', undefined, state)}>
                  {label(state)}
                </AppLink>
                <Bar value={count} maximum={max} />
                <strong>{count}</strong>
              </li>
            ))}
          </ul>
        </section>
        <section className="card analytics-panel">
          <h2>Требуют внимания</h2>
          <ul className="analytics-legend">
            {(
              [
                ['PENDING', summary.pending],
                ['UNINSPECTED', summary.uninspected],
                ['OVERDUE', summary.overdue],
                ['CLAIMS', summary.openClaims],
              ] as const
            ).map(([kind, count]) => (
              <li key={kind}>
                <AppLink go={go} to={workUrl(kind)}>
                  {lists[kind]} · {count}
                </AppLink>
              </li>
            ))}
          </ul>
          {!!Object.keys(summary.pendingTypes).length && (
            <ul className="analytics-legend">
              {Object.entries(summary.pendingTypes).map(([type, count]) => (
                <li key={type}>
                  <AppLink go={go} to={workUrl('PENDING', undefined, type)}>
                    {types[type]} · {count}
                  </AppLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="card analytics-panel">
        <h2>Проблемные обязательства</h2>
        <WorkTable rows={summary.urgent} kind="OVERDUE" go={go} />
        {summary.overdue > summary.urgent.length && (
          <AppLink go={go} to={workUrl('OVERDUE')}>
            Открыть полный список
          </AppLink>
        )}
      </section>
    </>
  );
}

type WorkPage = { items: WorkItem[]; totalPages: number; totalElements: number; page: number };
export function WorkList({ go }: { go: Go }) {
  const { params, update } = useFilters();
  const kind = params.get('kind') ?? 'OVERDUE';
  const filter = params.get('filter') ?? undefined;
  const supplierId = params.get('supplierId') ?? undefined;
  const page = Math.max(0, parseInt(params.get('page') ?? '0', 10) || 0);
  const read = useRead<WorkPage>(url('/analytics/work', { kind, filter, supplierId, page }));
  const supplier = useRead<{ name: string }>(supplierId ? '/suppliers/' + supplierId : null);
  return (
    <>
      <BackLink go={go} fallback="/dashboard" />
      <PageHeading
        title={lists[kind] ?? 'Рабочий список'}
        subtitle={[
          supplier.data?.name,
          kind === 'DELIVERIES' || kind === 'ACCEPTANCES'
            ? null
            : filter === 'RUNNING'
              ? 'Согласованные и в работе'
              : filter
                ? (types[filter] ?? label(filter))
                : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        action={<SecondaryButton onClick={read.retry}>Обновить</SecondaryButton>}
      />
      {Boolean(supplier.error) && <ReadState read={supplier} />}
      {read.data ? (
        <section className="card analytics-panel">
          <WorkTable rows={read.data.items} kind={kind} go={go} />
          <Pager
            page={read.data.page}
            totalPages={read.data.totalPages}
            totalElements={read.data.totalElements}
            onChange={(next) => update({ page: next })}
          />
        </section>
      ) : (
        <ReadState read={read} />
      )}
    </>
  );
}

type StatusRequest = {
  id: string;
  supplierId: string;
  state: string;
  fromStatus: string;
  toStatus: string;
  reason: string;
  requestedAt: string;
  requestedById: string;
  decisionComment: string | null;
};
export function StatusRequestDetail({ go, id }: { go: Go; id: string }) {
  const { current, can } = useAuth();
  const [confirmation, setConfirmation] = useState<boolean | null>(null);
  const read = useRead<StatusRequest>('/analytics/status-requests/' + id);
  const request = read.data;
  const supplier = useRead<{ name: string }>(request ? '/suppliers/' + request.supplierId : null);
  const permitted =
    request?.state === 'PENDING' &&
    can('PROCUREMENT_MANAGER') &&
    request.requestedById !== current?.user.id;
  return (
    <>
      <BackLink go={go} fallback="/status-requests" />
      <PageHeading title="Заявка на изменение статуса" subtitle={supplier.data?.name} />
      {Boolean(supplier.error) && <ReadState read={supplier} />}
      {!request ? (
        <ReadState read={read} />
      ) : (
        <section className="card analytics-panel">
          <h2>
            {label(request.fromStatus)} → {label(request.toStatus)}
          </h2>
          <p>
            {label(request.state)} · {dateTime(request.requestedAt)}
          </p>
          <p>{request.reason}</p>
          {request.decisionComment && <p>{request.decisionComment}</p>}
          <div className="row wrap">
            <AppLink go={go} to={profileUrl(request.supplierId)}>
              К поставщику
            </AppLink>
            {permitted && (
              <>
                <SecondaryButton onClick={() => setConfirmation(true)}>Согласовать</SecondaryButton>
                <SecondaryButton onClick={() => setConfirmation(false)}>Отклонить</SecondaryButton>
              </>
            )}
          </div>
          {confirmation != null && (
            <ConfirmForm
              title={confirmation ? 'Согласовать заявку' : 'Отклонить заявку'}
              requireComment={!confirmation}
              onClose={() => setConfirmation(null)}
              onSubmit={async (comment) => {
                await api.post('/suppliers/status-requests/' + id + '/decision', {
                  approve: confirmation,
                  comment,
                });
                read.retry();
              }}
            />
          )}
        </section>
      )}
    </>
  );
}
