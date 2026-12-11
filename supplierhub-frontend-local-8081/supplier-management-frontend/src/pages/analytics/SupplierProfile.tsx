import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../core/auth';
import { label } from '../../core/navigation';
import { Badge, Empty, PageHeading, SecondaryButton } from '../../ui/Shared';
import { RatingContext, Reasons, weight, type Explanation } from './RatingResult';
import {
  AppLink,
  BackLink,
  Bar,
  chartDate,
  criteria,
  currentUrl,
  dateTime,
  loadCategories,
  publishedScore,
  ratingState,
  ratingUrl,
  ReadState,
  ResultBadges,
  scoreText,
  SupplierTabs,
  url,
  useFilters,
  useRead,
  type Go,
  type Rating,
} from './shared';
import { OperationsMetrics, type OperationsSummary } from './Operations';

type Supplier = { name: string; status: string };
type Category = { id: string; name: string };

export function SupplierProfile({ id, go }: { id: string; go: Go }) {
  const { can } = useAuth();
  const { params, update } = useFilters();
  const supplier = useRead<Supplier>('/suppliers/' + id);
  const history = useRead<Rating[]>(`/ratings/supplier/${id}`);
  const operations = useRead<OperationsSummary>('/analytics/operations?supplierId=' + id);
  const category = params.get('category') ?? '';
  const categories = [...new Set((history.data ?? []).flatMap((r) => r.categoryId ?? []))];
  const categoryList = useRead(categories.length ? '/catalog/categories' : null, loadCategories);
  const selectedCategory = useRead<Category>(category ? '/catalog/categories/' + category : null);
  const scope = (history.data ?? [])
    .filter((rating) => (rating.categoryId ?? '') === category)
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.asOfAt.localeCompare(a.asOfAt) ||
        b.id.localeCompare(a.id),
    );
  const selected = scope.find((r) => r.id === params.get('snapshot')) ?? scope[0];
  const explanation = useRead<Explanation>(selected ? '/analytics/ratings/' + selected.id : null);
  const score = publishedScore(selected);
  const previous =
    selected &&
    scope
      .slice(scope.indexOf(selected) + 1)
      .find((r) => r.methodVersion === selected.methodVersion && publishedScore(r) != null);
  const previousScore = publishedScore(previous);
  const delta = score != null && previousScore != null ? score - previousScore : null;
  const historyData = [...scope].reverse().map((r) => ({
    time: Date.parse(r.createdAt),
    score: publishedScore(r),
    rating: r,
  }));
  const timestamps = historyData.map((r) => r.time);
  const timeDomain =
    timestamps.length > 1 && timestamps[0] < timestamps[timestamps.length - 1]
      ? [timestamps[0], timestamps[timestamps.length - 1]]
      : [(timestamps[0] ?? 0) - 60_000, (timestamps[0] ?? 0) + 60_000];
  function refresh() {
    supplier.retry();
    history.retry();
    operations.retry();
    explanation.retry();
  }
  return (
    <>
      <BackLink go={go} fallback="/suppliers" />
      <PageHeading
        title={supplier.data?.name ?? 'Поставщик'}
        subtitle="Аналитический профиль"
        action={
          <div className="row wrap">
            {supplier.data && <Badge value={supplier.data.status} />}
            <SecondaryButton onClick={refresh}>Обновить</SecondaryButton>
          </div>
        }
      />
      <SupplierTabs id={id} analytics go={go} />
      {!supplier.data && <ReadState read={supplier} />}
      <section className="card analytics-panel">
        <div className="analytics-filters">
          <label>
            Охват
            <select
              className="input"
              value={category}
              onChange={(e) => update({ category: e.target.value, snapshot: null })}
            >
              <option value="">Общий</option>
              {categories.map((key) => (
                <option key={key} value={key}>
                  {categoryList.data?.find((item) => item.id === key)?.name ??
                    (key === category ? selectedCategory.data?.name : null) ??
                    key}
                </option>
              ))}
            </select>
          </label>
          {Boolean(categoryList.error) && <ReadState read={categoryList} />}
          <label>
            Сохранённый расчёт
            <select
              className="input"
              value={selected?.id ?? ''}
              disabled={!selected}
              onChange={(e) => update({ snapshot: e.target.value })}
            >
              {!selected && <option value="">Нет сохранённых расчётов</option>}
              {scope.map((r) => (
                <option key={r.id} value={r.id}>
                  {dateTime(r.createdAt)} · {ratingState(r.state)} · {r.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <AppLink
            go={go}
            appearance="secondary"
            to={url('/analytics/compare', {
              ids: id,
              category,
              back: currentUrl(),
            })}
          >
            Добавить к сравнению
          </AppLink>
          {can('PROCUREMENT_MANAGER') && (
            <AppLink
              go={go}
              appearance="primary"
              to={url('/operation/rating-calculate', {
                supplier: id,
                category,
              })}
            >
              Рассчитать рейтинг
            </AppLink>
          )}
        </div>
        {!history.data ? (
          <ReadState read={history} />
        ) : selected ? (
          <>
            <div className="analytics-score">
              <strong>{scoreText(score)}</strong>
              {score != null && <span> / 100</span>}
              <ResultBadges state={selected.state} band={selected.band} />
            </div>
            <RatingContext rating={selected} category={selectedCategory.data?.name} />
            <p>
              Изменение балла ·{' '}
              {delta == null
                ? '—'
                : `${delta > 0 ? '+' : ''}${scoreText(delta)} к расчёту от ${dateTime(previous?.createdAt)}`}
            </p>
            <AppLink go={go} to={ratingUrl(selected.id)} appearance="secondary">
              Подробнее о расчёте
            </AppLink>
            {!explanation.data && <ReadState read={explanation} />}
            {explanation.data && score == null && <Reasons reasons={explanation.data.reasons} />}
          </>
        ) : (
          <Empty description="В выбранном охвате расчётов ещё нет." />
        )}
      </section>
      {!!selected && (
        <>
          <div className="analytics-grid">
            <section className="card analytics-panel">
              <h2>Критерии · 0–100</h2>
              <ul className="analytics-bars">
                {criteria.map((c) => {
                  const fraction = weight(explanation.data?.rules, c.weight);
                  return (
                    <li key={c.code}>
                      <AppLink go={go} to={ratingUrl(selected.id, c.code)}>
                        {c.title}
                        <small className="analytics-subtext">
                          Вес{' '}
                          {fraction == null ? '—' : (fraction * 100).toLocaleString('ru-BY') + ' %'}
                        </small>
                      </AppLink>
                      <Bar value={selected[c.score]} color={c.color} />
                      <strong>{scoreText(selected[c.score])}</strong>
                    </li>
                  );
                })}
              </ul>
            </section>
            <section className="card analytics-panel">
              <h2>История сохранённых результатов</h2>
              {historyData.some((entry) => entry.score != null) ? (
                <ResponsiveContainer width="100%" height={235}>
                  <LineChart data={historyData} margin={{ right: 24, left: 0, top: 12, bottom: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="time"
                      type="number"
                      domain={timeDomain}
                      tickFormatter={chartDate}
                      minTickGap={18}
                    />
                    <YAxis domain={[0, 100]} width={36} />
                    <Tooltip
                      content={({ payload }) => {
                        const entry = payload?.[0]?.payload as
                          | (typeof historyData)[number]
                          | undefined;
                        return entry ? (
                          <div className="analytics-tooltip">
                            {dateTime(entry.rating.createdAt)}
                            <br />
                            {scoreText(entry.score)} · {ratingState(entry.rating.state)}
                            <br />
                            Заказы / сегменты · {entry.rating.orderCount} / {entry.rating.lineCount}
                          </div>
                        ) : null;
                      }}
                    />
                    <Line
                      dataKey="score"
                      stroke="#315daa"
                      strokeWidth={2}
                      connectNulls={false}
                      isAnimationActive={false}
                      activeDot={(props) => {
                        const entry = props.payload as (typeof historyData)[number];
                        return (
                          <circle
                            cx={props.cx}
                            cy={props.cy}
                            r={7}
                            fill="#315daa"
                            cursor="pointer"
                            onClick={() => update({ snapshot: entry.rating.id })}
                          />
                        );
                      }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p className="muted">В этом охвате пока нет опубликованных баллов.</p>
              )}
              {historyData.filter((entry) => entry.score != null).length === 1 && (
                <p className="muted">Для динамики нужен ещё один опубликованный расчёт.</p>
              )}
              <ul className="analytics-history">
                {scope.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-pressed={selected.id === r.id}
                      onClick={() => update({ snapshot: r.id })}
                    >
                      {dateTime(r.createdAt)} · {scoreText(publishedScore(r))} · {label(r.state)}
                      <span className="analytics-subtext">
                        Заказы / сегменты · {r.orderCount} / {r.lineCount}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
      <section className="card analytics-panel">
        <h2>Текущие операции</h2>
        <p className="muted">Показатели на сегодня, отдельно от выбранного расчёта.</p>
        {operations.data ? (
          <OperationsMetrics summary={operations.data} supplierId={id} go={go} />
        ) : (
          <ReadState read={operations} />
        )}
      </section>
    </>
  );
}
