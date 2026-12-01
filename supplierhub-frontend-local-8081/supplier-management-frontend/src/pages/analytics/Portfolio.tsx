import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { api } from '../../core/api';
import { label } from '../../core/navigation';
import {
  Badge,
  Empty,
  ErrorBanner,
  Icon,
  Pager,
  PrimaryButton,
  SecondaryButton,
} from '../../ui/Shared';
import { useState } from 'react';
import { FullText } from '../../ui/FullText';
import { formatDate } from '../../core/navigation';
import type { OperationsSummary } from './Operations';
import './portfolio.css';
import {
  AppLink,
  bands,
  Bar,
  currentUrl,
  dateTime,
  profileUrl,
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
} from './shared';

const pageSize = 12;
const collator = new Intl.Collator('ru');
const statuses = ['ACTIVE', 'CANDIDATE', 'SUSPENDED', 'TERMINATED'];
const states = ['PUBLISHED', 'PRELIMINARY', 'INSUFFICIENT_DATA', 'MISSING'];
const bandOf = (row: PortfolioRow) => (row.state === 'PUBLISHED' ? row.band : 'NONE');
const scoreOf = (row: PortfolioRow) => (row.state === 'PUBLISHED' ? row.score : null);

export function Portfolio({ go }: { go: Go }) {
  const { params, update } = useFilters();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>();
  const read = useRead<PortfolioRow[]>('/analytics/portfolio');
  const businessDate = useRead<OperationsSummary>('/analytics/operations');
  function refresh() {
    if (read.loading || businessDate.loading) return;
    read.retry();
    businessDate.retry();
  }
  const search = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const band = params.get('band') ?? '';
  const state = params.get('state') ?? '';
  const sort = params.get('sort') ?? 'name';
  const ranking = params.get('ranking') ?? 'top';
  const ids = [...new Set((params.get('ids') ?? '').split(',').filter(Boolean))].slice(0, 4);
  const base = (read.data ?? []).filter(
    (row) =>
      (!status || row.status === status) &&
      row.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')),
  );
  const scores = base.flatMap((row) => {
    const score = scoreOf(row);
    return score == null ? [] : [score];
  });
  const groups = bands.map((item) => ({
    ...item,
    count: base.filter((row) => bandOf(row) === item.value).length,
  }));
  const rows = base.filter(
    (row) => (!band || bandOf(row) === band) && (!state || (row.state ?? 'MISSING') === state),
  );
  const top = rows
    .filter((row) => scoreOf(row) != null)
    .sort(
      (a, b) =>
        (ranking === 'bottom' ? 1 : -1) * (scoreOf(a)! - scoreOf(b)!) ||
        collator.compare(a.name, b.name),
    )
    .slice(0, 10);
  rows.sort((a, b) => {
    const aScore = scoreOf(a);
    const bScore = scoreOf(b);
    if (sort === 'high' || sort === 'low') {
      if (aScore == null && bScore != null) return 1;
      if (aScore != null && bScore == null) return -1;
      if (aScore != null && bScore != null && aScore !== bScore)
        return (sort === 'high' ? -1 : 1) * (aScore - bScore);
    }
    if (sort === 'date' && a.calculatedAt !== b.calculatedAt)
      return (
        Date.parse(b.calculatedAt ?? '1970-01-01') - Date.parse(a.calculatedAt ?? '1970-01-01')
      );
    return collator.compare(a.name, b.name) || a.supplierId.localeCompare(b.supplierId);
  });
  const pages = Math.ceil(rows.length / pageSize);
  const page = Math.min(
    Math.max(0, parseInt(params.get('page') ?? '0', 10) || 0),
    Math.max(pages - 1, 0),
  );
  function filters(values: Record<string, string | null>) {
    update({ ...values, page: null });
  }
  async function download() {
    setExporting(true);
    setExportError(undefined);
    try {
      await api.download('/reports/suppliers.xlsx', 'поставщики.xlsx');
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="portfolio-page">
      <header className="portfolio-header">
        <div>
          <h1>Аналитика поставщиков</h1>
          <p>Последний сохранённый общий расчёт каждого поставщика</p>
        </div>
        <div className="portfolio-header-actions">
          {businessDate.data && (
            <span className="portfolio-date">
              <Icon name="calendar" size={18} />
              Бизнес-дата {formatDate(businessDate.data.businessDate)}
            </span>
          )}
          <SecondaryButton disabled={read.loading || businessDate.loading} onClick={refresh}>
            <Icon name="refresh" size={17} />
            {read.loading ? 'Обновление…' : 'Обновить'}
          </SecondaryButton>
          <PrimaryButton busy={exporting} onClick={() => void download()}>
            <Icon name="download" size={18} />
            Выгрузить полный отчёт
          </PrimaryButton>
        </div>
      </header>
      {Boolean(businessDate.error) && (
        <ErrorBanner error={businessDate.error} onRetry={businessDate.retry} />
      )}
      <Tabs go={go} comparison={false} />
      <ErrorBanner error={exportError} />
      {!read.data ? (
        <ReadState read={read} />
      ) : (
        <>
          <section className="card analytics-filters" aria-label="Фильтры портфеля">
            <label>
              Поставщик
              <span className="portfolio-search">
                <Icon name="search" size={17} />
                <input
                  className="input"
                  placeholder="Поиск по названию…"
                  type="search"
                  value={search}
                  onChange={(e) => filters({ q: e.target.value })}
                />
              </span>
            </label>
            <label>
              Статус сотрудничества
              <select
                className="input"
                value={status}
                onChange={(e) => filters({ status: e.target.value })}
              >
                <option value="">Все статусы</option>
                {statuses.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Рейтинговая группа
              <select
                className="input"
                value={band}
                onChange={(e) => filters({ band: e.target.value })}
              >
                <option value="">Все группы</option>
                {bands.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Состояние результата
              <select
                className="input"
                value={state}
                onChange={(e) => filters({ state: e.target.value })}
              >
                <option value="">Все состояния</option>
                {states.map((k) => (
                  <option key={k} value={k}>
                    {ratingState(k === 'MISSING' ? null : k)}
                  </option>
                ))}
              </select>
            </label>
            <SecondaryButton
              onClick={() =>
                filters({
                  q: null,
                  status: null,
                  band: null,
                  state: null,
                  sort: null,
                  ranking: null,
                })
              }
            >
              Сбросить фильтры
            </SecondaryButton>
          </section>
          <div className="portfolio-kpis">
            {[
              { title: 'Поставщики в портфеле', value: base.length, icon: 'users' },
              {
                title: 'Средний опубликованный балл',
                value: scoreText(
                  scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
                ),
                note: `Оценено поставщиков: ${scores.length}`,
                icon: 'chart',
              },
              {
                title: 'Требуют внимания / низкая надёжность',
                value: scores.filter((value) => value < 70).length,
                icon: 'alert',
              },
              {
                title: 'Охват опубликованными оценками',
                value: base.length ? scoreText((100 * scores.length) / base.length) + ' %' : '—',
                note: `${scores.length} из ${base.length}`,
                icon: 'check',
              },
            ].map((metric) => (
              <section className="portfolio-kpi" key={metric.title}>
                <Icon name={metric.icon} size={25} />
                <div>
                  <span>{metric.title}</span>
                  <strong>{metric.value}</strong>
                  {metric.note && <small>{metric.note}</small>}
                </div>
              </section>
            ))}
          </div>
          <div className="portfolio-charts">
            <section className="card analytics-panel">
              <h2>Распределение в портфеле</h2>
              {base.length ? (
                <>
                  <div className="portfolio-distribution">
                    <div className="analytics-ring">
                      <ResponsiveContainer width="100%" height={220}>
                        <PieChart>
                          <Pie
                            data={groups}
                            dataKey="count"
                            nameKey="title"
                            innerRadius="60%"
                            outerRadius="86%"
                            isAnimationActive={false}
                            onClick={(_, index) =>
                              filters({
                                band: band === groups[index].value ? null : groups[index].value,
                              })
                            }
                          >
                            {groups.map((item) => (
                              <Cell
                                key={item.value}
                                fill={item.color}
                                opacity={!band || band === item.value ? 1 : 0.35}
                                cursor="pointer"
                              />
                            ))}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="portfolio-ring-label" aria-hidden="true">
                        <strong>{base.length}</strong>
                        <small>поставщиков</small>
                      </div>
                    </div>
                    <ul className="analytics-legend">
                      {groups.map((item) => (
                        <li key={item.value}>
                          <button
                            type="button"
                            aria-pressed={band === item.value}
                            onClick={() =>
                              filters({ band: band === item.value ? null : item.value })
                            }
                          >
                            <span style={{ backgroundColor: item.color }} />
                            {item.title}
                            <strong>
                              {item.count} ({scoreText((100 * item.count) / base.length)} %)
                            </strong>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="portfolio-result-counts">
                    {states
                      .slice(1)
                      .map(
                        (k) =>
                          `${ratingState(k === 'MISSING' ? null : k)}: ${base.filter((row) => (row.state ?? 'MISSING') === k).length}`,
                      )
                      .join(' · ')}
                  </p>
                </>
              ) : (
                <Empty description="В портфеле нет поставщиков по выбранным фильтрам." />
              )}
            </section>
            <section className="card analytics-panel portfolio-ranking">
              <h2>Ранжирование · 0–100</h2>
              <label className="analytics-inline">
                Порядок
                <select
                  className="input"
                  value={ranking}
                  onChange={(e) => update({ ranking: e.target.value })}
                >
                  <option value="top">Наиболее надёжные</option>
                  <option value="bottom">Требуют внимания</option>
                </select>
              </label>
              {top.length ? (
                <ol className="portfolio-ranking-list" aria-label="Ранжирование поставщиков">
                  {top.map((row, index) => (
                    <li key={row.supplierId}>
                      <span className="portfolio-rank-number">{index + 1}</span>
                      <FullText
                        text={`${row.name} · ${scoreText(row.score)} · ${label(row.band)} · ${dateTime(row.calculatedAt)}`}
                      >
                        <AppLink go={go} to={profileUrl(row.supplierId)}>
                          {row.name}
                        </AppLink>
                      </FullText>
                      <Bar
                        value={row.score}
                        color={bands.find((x) => x.value === row.band)?.color}
                      />
                      <strong>{scoreText(row.score)}</strong>
                    </li>
                  ))}
                </ol>
              ) : (
                <Empty description="В выбранной группе нет опубликованных оценок." />
              )}
            </section>
          </div>
          <section className="card analytics-panel portfolio-suppliers">
            <div className="portfolio-table-header">
              <h2>
                <Icon name="repeat" size={20} />
                Поставщики в выбранной группе
              </h2>
              <div className="analytics-filters">
                <label>
                  Сортировка
                  <select
                    className="input"
                    value={sort}
                    onChange={(e) => filters({ sort: e.target.value })}
                  >
                    <option value="name">По названию</option>
                    <option value="high">По баллу ↓</option>
                    <option value="low">По баллу ↑</option>
                    <option value="date">Сначала новые расчёты</option>
                  </select>
                </label>
                <SecondaryButton
                  disabled={ids.length < 2}
                  onClick={() =>
                    go(url('/analytics/compare', { ids: ids.join(','), back: currentUrl() }))
                  }
                >
                  Сравнить ({ids.length})
                </SecondaryButton>
                {!!ids.length && (
                  <SecondaryButton onClick={() => update({ ids: null })}>
                    Снять отметки
                  </SecondaryButton>
                )}
                <small className="muted">Для сравнения выбери от 2 до 4 поставщиков.</small>
              </div>
            </div>
            {!!rows.length ? (
              <>
                <div className="table-scroll">
                  <table className="portfolio-table">
                    <colgroup>
                      <col className="portfolio-col-choice" />
                      <col className="portfolio-col-name" />
                      <col className="portfolio-col-status" />
                      <col className="portfolio-col-score" />
                      <col className="portfolio-col-result" />
                      <col className="portfolio-col-date" />
                      <col className="portfolio-col-volume" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Выбор</th>
                        <th scope="col">Поставщик</th>
                        <th scope="col">Статус</th>
                        <th scope="col">Балл</th>
                        <th scope="col">Результат</th>
                        <th scope="col">Дата расчёта</th>
                        <th scope="col">Заказы / сегменты</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => {
                        const checked = ids.includes(row.supplierId);
                        return (
                          <tr key={row.supplierId}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Сравнить · ${row.name}`}
                                checked={checked}
                                disabled={!checked && ids.length === 4}
                                onChange={() =>
                                  update({
                                    ids: (checked
                                      ? ids.filter((id) => id !== row.supplierId)
                                      : [...ids, row.supplierId]
                                    ).join(','),
                                  })
                                }
                              />
                            </td>
                            <th scope="row">
                              <FullText text={row.name}>
                                <AppLink go={go} to={profileUrl(row.supplierId)}>
                                  {row.name}
                                </AppLink>
                              </FullText>
                            </th>
                            <td>
                              <Badge value={row.status} />
                            </td>
                            <td>{scoreText(scoreOf(row))}</td>
                            <td>
                              <ResultBadges state={row.state} band={row.band} />
                              {row.ratingId && (
                                <AppLink go={go} to={ratingUrl(row.ratingId)}>
                                  Результат
                                </AppLink>
                              )}
                            </td>
                            <td>{dateTime(row.calculatedAt)}</td>
                            <td>
                              {row.orderCount ?? '—'} / {row.lineCount ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager
                  page={page}
                  totalPages={pages}
                  totalElements={rows.length}
                  onChange={(p) => update({ page: p })}
                />
              </>
            ) : (
              <Empty description="Нет поставщиков по выбранным фильтрам." />
            )}
          </section>
        </>
      )}
    </div>
  );
}
