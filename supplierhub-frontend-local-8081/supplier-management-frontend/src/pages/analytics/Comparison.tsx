import { formatDate, label } from '../../core/navigation';
import { Empty, PageHeading, SearchInput, SecondaryButton } from '../../ui/Shared';
import {
  AppLink,
  BackLink,
  Bar,
  criteria,
  dateTime,
  loadCategories,
  profileUrl,
  publishedScore,
  ratingState,
  ratingUrl,
  ReadState,
  ResultBadges,
  scoreText,
  Tabs,
  url,
  useFilters,
  useRead,
  type Go,
  type PortfolioRow,
  type Rating,
} from './shared';

const seriesColors = ['#315daa', '#067d76', '#79528d', '#a65427'];

export function Comparison({ go }: { go: Go }) {
  const { params, update } = useFilters();
  const portfolio = useRead<PortfolioRow[]>('/analytics/portfolio');
  const categories = useRead('/catalog/categories', loadCategories);
  const ids = [...new Set((params.get('ids') ?? '').split(',').filter(Boolean))].slice(0, 4);
  const categoryId = params.get('category') ?? '';
  const search = params.get('q') ?? '';
  const selected = ids.flatMap((id) => {
    const supplier = portfolio.data?.find((p) => p.supplierId === id);
    return supplier ? [supplier] : [];
  });
  const validIds = selected.map((supplier) => supplier.supplierId);
  const query = url('/analytics/comparison', { ids: validIds.join(','), categoryId });
  const snapshots = useRead<Rating[]>(selected.length >= 2 ? query : null);
  const options = (portfolio.data ?? []).filter(
    (p) =>
      !ids.includes(p.supplierId) &&
      p.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')),
  );
  const participants = selected.map((supplier, index) => ({
    supplier,
    rating: snapshots.data?.find((r) => r.supplierId === supplier.supplierId),
    color: seriesColors[index],
  }));
  const present = participants.flatMap((p) => (p.rating ? [p.rating] : []));
  const differentMethods = new Set(present.map((r) => r.methodVersion)).size > 1;
  const differentWindows = new Set(present.map((r) => r.periodStart + '/' + r.periodEnd)).size > 1;
  const missing = categoryId ? 'Нет расчёта по выбранной категории' : 'Нет общего расчёта';
  const setIds = (next: string[]) => update({ ids: next.join(',') });
  const controls = [
    { label: 'Итоговый балл', value: (r: Rating) => scoreText(publishedScore(r)) },
    ...criteria.map((c) => ({
      label: c.code + ' · ' + c.title,
      value: (r: Rating) => scoreText(r[c.score]),
    })),
    { label: 'Группа', value: (r: Rating) => (r.state === 'PUBLISHED' ? label(r.band) : '—') },
    { label: 'Состояние', value: (r: Rating) => ratingState(r.state) },
    {
      label: 'Период',
      value: (r: Rating) => formatDate(r.periodStart) + ' – ' + formatDate(r.periodEnd),
    },
    { label: 'Дата расчёта', value: (r: Rating) => dateTime(r.createdAt) },
    { label: 'Заказы / сегменты', value: (r: Rating) => r.orderCount + ' / ' + r.lineCount },
    { label: 'Методика', value: (r: Rating) => r.methodVersion },
  ];
  return (
    <>
      {params.has('back') && <BackLink go={go} fallback="/analytics" />}
      <PageHeading
        title="Сравнение поставщиков"
        subtitle="Последние сохранённые оценки в одном охвате"
        action={
          <SecondaryButton
            onClick={() => {
              portfolio.retry();
              categories.retry();
              snapshots.retry();
            }}
          >
            Обновить
          </SecondaryButton>
        }
      />
      <Tabs go={go} comparison />
      {!portfolio.data ? (
        <ReadState read={portfolio} />
      ) : (
        <section className="card analytics-panel">
          <div className="analytics-filters">
            <label>
              Поиск по названию
              <SearchInput
                value={search}
                placeholder="Название поставщика"
                onChange={(value) => update({ q: value })}
              />
            </label>
            <label>
              Поставщик
              <select
                className="input"
                value=""
                disabled={validIds.length >= 4}
                onChange={(e) => {
                  if (e.target.value) setIds([...validIds, e.target.value]);
                }}
              >
                <option value="">
                  {validIds.length >= 4
                    ? 'Выбрано 4 поставщика'
                    : options.length
                      ? 'Добавить поставщика'
                      : 'Нет совпадений'}
                </option>
                {options.map((p) => (
                  <option key={p.supplierId} value={p.supplierId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Охват
              <select
                className="input"
                value={categoryId}
                onChange={(e) => update({ category: e.target.value })}
              >
                <option value="">Общий</option>
                {categories.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <SecondaryButton disabled={!ids.length} onClick={() => setIds([])}>
              Очистить выбор
            </SecondaryButton>
          </div>
          {Boolean(categories.error) && <ReadState read={categories} />}
          <p className="muted">
            Выбрано {selected.length} из 4. Для сравнения нужны как минимум два поставщика.
          </p>
          {!!selected.length && (
            <ul className="analytics-selected">
              {selected.map((p, index) => (
                <li key={p.supplierId}>
                  <span>{p.name}</span>
                  <button
                    type="button"
                    disabled={index === 0}
                    aria-label={`Передвинуть влево · ${p.name}`}
                    onClick={() => {
                      const next = [...validIds];
                      [next[index - 1], next[index]] = [next[index], next[index - 1]];
                      setIds(next);
                    }}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    aria-label={`Убрать · ${p.name}`}
                    onClick={() => setIds(ids.filter((id) => id !== p.supplierId))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!options.length && <p className="muted">Нет поставщиков по этому поиску.</p>}
        </section>
      )}
      {selected.length >= 2 &&
        (!snapshots.data ? (
          <ReadState read={snapshots} />
        ) : (
          <>
            {(differentMethods || differentWindows) && (
              <p className="analytics-notice">
                {differentMethods
                  ? 'Методики различаются. Сопоставляй контекст расчётов в матрице.'
                  : 'Периоды расчётов различаются. Сопоставляй даты и объём выборки.'}
              </p>
            )}
            <div className="analytics-metrics">
              {participants.map(({ supplier, rating, color }) => (
                <section
                  key={supplier.supplierId}
                  className="card analytics-panel analytics-participant"
                  style={{ borderTopColor: color }}
                >
                  <h2>
                    <AppLink go={go} to={profileUrl(supplier.supplierId)}>
                      {supplier.name}
                    </AppLink>
                  </h2>
                  <p className="muted">{label(supplier.status)}</p>
                  {rating ? (
                    <>
                      <div className="analytics-score">
                        <strong>{scoreText(publishedScore(rating))}</strong>
                      </div>
                      <ResultBadges state={rating.state} band={rating.band} />
                      <p>
                        {dateTime(rating.createdAt)}
                        <br />
                        Заказы / сегменты · {rating.orderCount} / {rating.lineCount}
                      </p>
                      <AppLink go={go} to={ratingUrl(rating.id)}>
                        Результат
                      </AppLink>
                    </>
                  ) : (
                    <p>{missing}</p>
                  )}
                </section>
              ))}
            </div>
            {!differentMethods && (
              <section className="card analytics-panel">
                <h2>Сравнение критериев · 0–100</h2>
                {!present.length ? (
                  <Empty description={missing} />
                ) : (
                  <div className="analytics-grid">
                    {criteria.map((c) => (
                      <div key={c.code}>
                        <h3>
                          {c.code} · {c.title}
                        </h3>
                        <ul className="analytics-bars">
                          {participants.map(({ supplier, rating, color }) => (
                            <li
                              key={supplier.supplierId}
                              title={`${supplier.name} · ${c.title} · ${scoreText(rating?.[c.score])}`}
                            >
                              {rating ? (
                                <AppLink go={go} to={ratingUrl(rating.id, c.code)}>
                                  {supplier.name}
                                </AppLink>
                              ) : (
                                <span>{supplier.name}</span>
                              )}
                              <Bar value={rating?.[c.score]} color={color} />
                              <strong>{scoreText(rating?.[c.score])}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
            <section className="card analytics-panel">
              <h2>Матрица сравнения</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Показатель</th>
                      {participants.map(({ supplier }) => (
                        <th key={supplier.supplierId} scope="col">
                          {supplier.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {controls.map((row) => (
                      <tr key={row.label}>
                        <th scope="row">{row.label}</th>
                        {participants.map(({ supplier, rating }) => (
                          <td key={supplier.supplierId}>
                            {rating ? row.value(rating) : row.label === 'Состояние' ? missing : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ))}
    </>
  );
}
