import { useRef } from 'react';
import { FullText } from '../../ui/FullText';
import { allRows } from '../../core/data';
import './rating-result.css';
import { useAuth } from '../../core/auth';
import { formatDate, formatDecimal, label } from '../../core/navigation';
import { Empty, ErrorBanner, Icon, PageHeading, Pager, SecondaryButton } from '../../ui/Shared';
import {
  AppLink,
  BackLink,
  criteria,
  currentUrl,
  dateTime,
  profileUrl,
  publishedScore,
  ReadState,
  ResultBadges,
  scoreText,
  url,
  useFilters,
  useRead,
  type Go,
  type Rating,
} from './shared';

type Segment = {
  orderId: string;
  orderNumber: string;
  segmentKey: string;
  product: string;
  category: string;
  unit: string;
  ratingDueOn: string;
  input: {
    id: string;
    orderedQty: number;
    deliveredOnTimeQty: number;
    fulfilledQty: number;
    qualityCheckedQty: number;
    qualityGoodQty: number;
    timelinessScore: number | null;
    completenessScore: number | null;
    qualityScore: number | null;
    selectionReason: string;
    sourceCutoffAt: string;
  };
};
export type Explanation = {
  rating: Rating;
  supplierName: string;
  categoryName: string | null;
  rules: Record<string, unknown>;
  reasons: Record<string, string>;
  expert: {
    id: string;
    score: number;
    justification: string;
    periodStart: string;
    periodEnd: string;
    applicableFrom: string;
    applicableTo: string;
    approvedAt: string;
    approvedById: string;
  } | null;
  segments: Segment[];
};

export function weight(rules: Explanation['rules'] | undefined, key: string) {
  const value = rules?.[key];
  return typeof value === 'number' ? value : null;
}

export function RatingContext({ rating, category }: { rating: Rating; category?: string | null }) {
  return (
    <dl className="analytics-context">
      <div>
        <dt>Расчёт сохранён</dt>
        <dd>{dateTime(rating.createdAt)}</dd>
      </div>
      <div>
        <dt>Период</dt>
        <dd>
          {formatDate(rating.periodStart)} – {formatDate(rating.periodEnd)}
        </dd>
      </div>
      <div>
        <dt>Охват</dt>
        <dd>
          <FullText text={rating.scope === 'OVERALL' ? 'Общий' : (category ?? 'По категории')}>
            {rating.scope === 'OVERALL' ? 'Общий' : (category ?? 'По категории')}
          </FullText>
        </dd>
      </div>
      <div>
        <dt>Методика</dt>
        <dd>
          <FullText text={rating.methodVersion}>{rating.methodVersion}</FullText>
        </dd>
      </div>
      <div>
        <dt>Заказы / сегменты</dt>
        <dd>
          {rating.orderCount} / {rating.lineCount}
        </dd>
      </div>
    </dl>
  );
}

export function Reasons({ reasons }: { reasons: Explanation['reasons'] }) {
  const messages = Object.entries(reasons);
  return (
    <section className="analytics-notice">
      <h3>Почему рейтинг не опубликован</h3>
      {messages.length ? (
        <ul>
          {messages.map(([key, reason]) => (
            <li key={key}>{reason}</li>
          ))}
        </ul>
      ) : (
        <p>Для этого снимка причины отсутствуют.</p>
      )}
    </section>
  );
}

const inputScore = { K1: 'timelinessScore', K2: 'completenessScore', K3: 'qualityScore' } as const;
const selectionLabels: Record<string, string> = {
  DUE_IN_PERIOD: 'Срок в периоде',
  OPEN_AT_PERIOD_START: 'Открыто на начало периода',
};

const loadUnits = (path: string) =>
  allRows(path).then((rows) => new Map(rows.map((row) => [String(row.code), String(row.name)])));

function SavedQuantity({
  value,
  unit,
  units,
}: {
  value: number | null;
  unit: string;
  units?: Map<string, string>;
}) {
  const name = units?.get(unit) ?? unit;
  const display = name?.toLocaleLowerCase('ru') === 'штука' ? 'шт.' : name;
  const quantity = formatDecimal(value, 3);
  return (
    <FullText text={quantity + (name ? ' ' + name + ' · сохранённый код единицы ' + unit : '')}>
      {quantity + (display ? ' ' + display : '')}
    </FullText>
  );
}

export function RatingResult({ id, go }: { id: string; go: Go }) {
  const { can } = useAuth();
  const { params, update } = useFilters();
  const detail = useRef<HTMLElement>(null);
  const read = useRead<Explanation>('/analytics/ratings/' + id);
  const units = useRead('/catalog/units', loadUnits);
  const mode = criteria.some((c) => c.code === params.get('criterion'))
    ? params.get('criterion')!
    : 'ALL';
  const filter = params.get('segments') ?? 'all';
  function select(code: string) {
    update({ criterion: code, page: null, segments: null });
    detail.current?.focus();
    detail.current?.scrollIntoView({ block: 'start' });
  }
  if (!read.data)
    return (
      <div className="rating-result">
        <BackLink go={go} fallback="/ratings" />
        <PageHeading title="Результат рейтинга" />
        <ReadState read={read} />
      </div>
    );
  const { rating, supplierName, categoryName, expert, rules, reasons, segments } = read.data;
  const score = publishedScore(rating);
  const items = criteria.map((c) => {
    const value = rating[c.score];
    const fraction = weight(rules, c.weight);
    const contribution = value == null || fraction == null ? null : value * fraction;
    const gap =
      contribution == null || fraction == null ? null : Math.max(0, 100 * fraction - contribution);
    return { ...c, value, fraction, contribution, gap };
  });
  const loss = [...items].sort((a, b) => (b.gap ?? -1) - (a.gap ?? -1))[0];
  const field = inputScore[mode as keyof typeof inputScore];
  const rows = field
    ? segments
        .filter(({ input }) =>
          filter === 'missing'
            ? input[field] == null
            : filter === 'reduced'
              ? input[field] != null && input[field] < 100
              : true,
        )
        .sort((a, b) => (a.input[field] ?? Infinity) - (b.input[field] ?? Infinity))
    : segments;
  const pages = Math.ceil(rows.length / 15);
  const page = Math.min(
    Math.max(0, parseInt(params.get('page') ?? '0', 10) || 0),
    Math.max(0, pages - 1),
  );
  const renderK1 = (row: Segment) => (
    <td>
      <strong className="rating-input-score">{scoreText(row.input.timelinessScore)}</strong>
      <span className="rating-input-quantity">
        <SavedQuantity value={row.input.deliveredOnTimeQty} unit={row.unit} units={units.data} />
      </span>
    </td>
  );
  const renderK2 = (row: Segment) => (
    <td>
      <strong className="rating-input-score">{scoreText(row.input.completenessScore)}</strong>
      <span className="rating-input-quantity">
        <SavedQuantity value={row.input.fulfilledQty} unit={row.unit} units={units.data} />
      </span>
    </td>
  );
  const renderK3 = (row: Segment) => (
    <td>
      <strong className="rating-input-score">{scoreText(row.input.qualityScore)}</strong>
      <span className="rating-input-quantity">
        <FullText
          text={
            'Годное / проверенное · ' +
            formatDecimal(row.input.qualityGoodQty, 3) +
            ' / ' +
            formatDecimal(row.input.qualityCheckedQty, 3) +
            (row.unit ? ' · сохранённый код единицы ' + row.unit : '')
          }
        >
          {formatDecimal(row.input.qualityGoodQty, 3) +
            ' / ' +
            formatDecimal(row.input.qualityCheckedQty, 3) +
            (row.unit ? ' ' + (units.data?.get(row.unit) ?? row.unit) : '')}
        </FullText>
      </span>
    </td>
  );
  return (
    <div className="rating-result">
      <BackLink go={go} fallback="/ratings" />
      <PageHeading
        title={supplierName}
        subtitle="Сохранённый результат рейтинга"
        action={
          <div className="row wrap rating-actions">
            <AppLink go={go} to={profileUrl(rating.supplierId)} appearance="secondary">
              <Icon name="building" size={18} />К поставщику
            </AppLink>
            {can('PROCUREMENT_MANAGER') && (
              <AppLink
                go={go}
                appearance="primary"
                to={url('/operation/rating-calculate', {
                  supplier: rating.supplierId,
                  category: rating.categoryId,
                })}
              >
                <Icon name="chart" size={18} />
                Рассчитать рейтинг
              </AppLink>
            )}
            <SecondaryButton
              disabled={read.loading}
              onClick={() => {
                read.retry();
                units.retry();
              }}
            >
              <Icon name="refresh" size={18} />
              Обновить
            </SecondaryButton>
          </div>
        }
      />
      <section className="card analytics-panel rating-summary">
        <div className="analytics-score">
          <strong>{scoreText(score)}</strong>
          {score != null && <span> / 100</span>}
          <ResultBadges state={rating.state} band={rating.band} />
        </div>
        <RatingContext rating={rating} category={categoryName} />
        {score == null && (
          <div className="rating-reasons">
            <Reasons reasons={reasons} />
          </div>
        )}
      </section>
      <section className="card analytics-panel rating-contributions">
        <h2>{score == null ? 'Доступные критерии' : 'Вклад критериев · 0–100'}</h2>
        {score != null && items.every((item) => item.contribution != null) && (
          <div className="analytics-stack" aria-label="Взвешенные вклады критериев">
            {items.map((item) => (
              <button
                type="button"
                key={item.code}
                title={`${item.title} · ${scoreText(item.contribution)}`}
                aria-label={`${item.title} · ${scoreText(item.contribution)}`}
                style={{ width: item.contribution + '%', backgroundColor: item.color }}
                onClick={() => select(item.code)}
              />
            ))}
          </div>
        )}
        <div className="table-scroll">
          <table className="rating-contribution-table">
            <thead>
              <tr>
                <th scope="col">Критерий</th>
                <th scope="col">Балл</th>
                <th scope="col">Вес</th>
                {score != null && (
                  <>
                    <th scope="col">Вклад</th>
                    <th scope="col">Недобрано</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.code}>
                  <th scope="row">
                    <button
                      type="button"
                      className="rating-criterion-action"
                      onClick={() => select(item.code)}
                    >
                      <span
                        className="rating-criterion-key"
                        style={{ backgroundColor: item.color }}
                        aria-hidden="true"
                      />
                      {item.code} · {item.title}
                    </button>
                  </th>
                  <td>{scoreText(item.value)}</td>
                  <td>{item.fraction == null ? '—' : formatDecimal(100 * item.fraction) + ' %'}</td>
                  {score != null && (
                    <>
                      <td>{scoreText(item.contribution)}</td>
                      <td>{scoreText(item.gap)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {score != null && (loss.gap ?? 0) > 0 && (
          <p className="muted">
            Наибольший недобор · {loss.title}, {scoreText(loss.gap)} балла.
          </p>
        )}
      </section>
      <section ref={detail} tabIndex={-1} className="card analytics-panel rating-evidence">
        <h2>
          <Icon name="repeat" size={21} />
          Основания расчёта
        </h2>
        <div className="tab-row" aria-label="Детализация критерия">
          {[{ code: 'ALL', title: 'Все сегменты' }, ...criteria].map((c) => (
            <button
              key={c.code}
              type="button"
              className={'tab' + (mode === c.code ? ' selected' : '')}
              aria-pressed={mode === c.code}
              onClick={() => select(c.code)}
            >
              {c.title}
            </button>
          ))}
        </div>
        {mode === 'K4' ? (
          expert ? (
            <>
              <p>
                <strong>{scoreText(expert.score)} / 100</strong> · {expert.justification}
              </p>
              <dl className="analytics-context">
                <div>
                  <dt>Наблюдения</dt>
                  <dd>
                    {formatDate(expert.periodStart)} – {formatDate(expert.periodEnd)}
                  </dd>
                </div>
                <div>
                  <dt>Применимость</dt>
                  <dd>
                    {formatDate(expert.applicableFrom)} – {formatDate(expert.applicableTo)}
                  </dd>
                </div>
                <div>
                  <dt>Утверждена</dt>
                  <dd>{dateTime(expert.approvedAt)}</dd>
                </div>
              </dl>
              <AppLink go={go} to={url('/assessments/' + expert.id, { back: currentUrl() })}>
                Открыть экспертную оценку
              </AppLink>
            </>
          ) : (
            <Empty description="Экспертная оценка к этому снимку не привязана." />
          )
        ) : (
          <>
            <p className="muted">
              В таблице сохранены входные данные расчёта. Ссылка открывает текущее состояние заказа.
            </p>
            {Boolean(units.error) && <ErrorBanner error={units.error} onRetry={units.retry} />}
            {field && (
              <label className="analytics-inline">
                Показать сегменты
                <select
                  className="input"
                  value={filter}
                  onChange={(e) => update({ segments: e.target.value, page: null })}
                >
                  <option value="all">Все, сначала минимальные баллы</option>
                  <option value="reduced">Балл ниже 100</option>
                  <option value="missing">Балл отсутствует</option>
                </select>
              </label>
            )}
            {rows.length ? (
              <>
                <div className="table-scroll">
                  <table className="rating-evidence-table">
                    <colgroup>
                      <col className="rating-col-order" />
                      <col className="rating-col-product" />
                      <col className="rating-col-plan" />
                      <col className="rating-col-date" />
                      <col className="rating-col-reason" />
                      {(mode === 'ALL' || mode === 'K1') && <col className="rating-col-score" />}
                      {(mode === 'ALL' || mode === 'K2') && <col className="rating-col-score" />}
                      {(mode === 'ALL' || mode === 'K3') && <col className="rating-col-score" />}
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Заказ / сегмент</th>
                        <th scope="col">Товар / категория</th>
                        <th scope="col">План</th>
                        <th scope="col">Рейтинговый срок</th>
                        <th scope="col">Причина включения</th>
                        {(mode === 'ALL' || mode === 'K1') && (
                          <th scope="col">К сроку · балл K1</th>
                        )}
                        {(mode === 'ALL' || mode === 'K2') && (
                          <th scope="col">Принято нетто · балл K2</th>
                        )}
                        {(mode === 'ALL' || mode === 'K3') && (
                          <th scope="col">Годное / проверенное · балл K3</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(page * 15, (page + 1) * 15).map((row) => (
                        <tr key={row.input.id}>
                          <th scope="row">
                            <FullText text={row.orderNumber + ' · ' + row.segmentKey}>
                              <AppLink
                                go={go}
                                to={url('/orders/' + row.orderId, { back: currentUrl() })}
                              >
                                {row.orderNumber}
                              </AppLink>
                            </FullText>
                            <small className="analytics-subtext">
                              <FullText text={row.segmentKey}>
                                {row.segmentKey?.length > 16
                                  ? row.segmentKey.slice(0, 8) + '…'
                                  : row.segmentKey || '—'}
                              </FullText>
                            </small>
                          </th>
                          <td>
                            <FullText text={row.product || '—'}>{row.product || '—'}</FullText>
                            <small className="analytics-subtext">
                              <FullText text={row.category || '—'}>{row.category || '—'}</FullText>
                            </small>
                          </td>
                          <td>
                            <SavedQuantity
                              value={row.input.orderedQty}
                              unit={row.unit}
                              units={units.data}
                            />
                          </td>
                          <td>{formatDate(row.ratingDueOn)}</td>
                          <td>
                            <FullText
                              text={
                                selectionLabels[row.input.selectionReason] ??
                                label(row.input.selectionReason)
                              }
                            >
                              {selectionLabels[row.input.selectionReason] ??
                                label(row.input.selectionReason)}
                            </FullText>
                          </td>
                          {(mode === 'ALL' || mode === 'K1') && renderK1(row)}
                          {(mode === 'ALL' || mode === 'K2') && renderK2(row)}
                          {(mode === 'ALL' || mode === 'K3') && renderK3(row)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager
                  page={page}
                  totalPages={pages}
                  totalElements={rows.length}
                  onChange={(next) => update({ page: next })}
                />
              </>
            ) : (
              <Empty description="Нет сохранённых сегментов по выбранному фильтру." />
            )}
          </>
        )}
      </section>
    </div>
  );
}
