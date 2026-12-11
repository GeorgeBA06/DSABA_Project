import { useEffect, useMemo, useState } from 'react';
import { api } from '../core/api';
import { findResource } from '../core/resources';
import { useAuth } from '../core/auth';
import type { JsonRecord } from '../core/types';
import {
  ConfirmForm,
  DataTable,
  Dialog,
  ErrorBanner,
  Icon,
  Loading,
  PageHeading,
  Pager,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  usePageData,
} from '../ui/Shared';
import { label } from '../core/navigation';
import { canDecide } from '../core/data';
import { AppLink } from './analytics/shared';

const registrySections = [
  {
    label: 'Поставщики и согласования',
    links: [
      { id: 'suppliers', name: 'Поставщики' },
      { id: 'status-requests', name: 'Заявки на изменение статуса' },
    ],
  },
  {
    label: 'Каталог',
    links: [
      { id: 'products', name: 'Товары' },
      { id: 'categories', name: 'Категории' },
      { id: 'units', name: 'Единицы измерения' },
    ],
  },
  {
    label: 'Исполнение закупок',
    links: [
      { id: 'deliveries', name: 'Поступления' },
      { id: 'acceptances', name: 'Приёмки' },
      { id: 'returns', name: 'Возвраты' },
      { id: 'corrections', name: 'Исправления' },
    ],
  },
  {
    label: 'Рейтинги и оценки',
    links: [
      { id: 'ratings', name: 'Рейтинги' },
      { id: 'assessments', name: 'Экспертные оценки' },
    ],
  },
];

export function Registry({ id, go }: { id: string; go: (path: string) => void }) {
  const resource = findResource(id);
  const { can, current } = useAuth();
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [review, setReview] = useState<JsonRecord | null>(null);
  const [reviewApprove, setReviewApprove] = useState<boolean | null>(null);
  const supportsSearch = id === 'suppliers';
  const query = search.trim();
  const normalizedQuery = query.toLocaleLowerCase('ru');
  const section = registrySections.find(({ links }) => links.some((link) => link.id === id));
  useEffect(() => {
    if (!supportsSearch || query === submittedSearch) return;
    const timer = window.setTimeout(() => {
      setPage(0);
      setSubmittedSearch(query);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, submittedSearch, supportsSearch]);
  const path = useMemo(
    () =>
      `${resource?.endpoint || ''}${supportsSearch && submittedSearch ? `?search=${encodeURIComponent(submittedSearch)}` : ''}`,
    [resource?.endpoint, submittedSearch, supportsSearch],
  );
  const { data, busy, error } = usePageData<JsonRecord>(path, page, version);
  if (!resource || !can(...resource.access))
    return <ErrorBanner error="Раздел недоступен для вашей роли." />;
  const visible = supportsSearch
    ? data?.items || []
    : (data?.items || []).filter(
        (row) =>
          query === '' ||
          Object.values(row).some(
            (value) =>
              (typeof value === 'string' || typeof value === 'number') &&
              [value, label(value)].some((text) =>
                String(text).toLocaleLowerCase('ru').includes(normalizedQuery),
              ),
          ),
      );
  return (
    <>
      <PageHeading
        title={resource.title}
        subtitle="Реестр и операции с данными"
        action={
          <div className="row wrap">
            <SecondaryButton onClick={() => setVersion((v) => v + 1)}>
              <Icon name="refresh" size={16} /> Обновить
            </SecondaryButton>
            {resource.canCreate &&
              (!['categories', 'units'].includes(id) || can('PROCUREMENT_MANAGER')) && (
                <PrimaryButton onClick={() => go(`/${id}/new`)}>
                  <Icon name="plus" size={16} /> Добавить
                </PrimaryButton>
              )}
            {id === 'claims' && (
              <PrimaryButton onClick={() => go('/operation/claim-create')}>
                Создать претензию
              </PrimaryButton>
            )}
            {id === 'assessments' && (
              <PrimaryButton onClick={() => go('/operation/assessment-create')}>
                Новая оценка
              </PrimaryButton>
            )}
            {id === 'ratings' && can('PROCUREMENT_MANAGER') && (
              <PrimaryButton onClick={() => go('/operation/rating-calculate')}>
                Рассчитать рейтинг
              </PrimaryButton>
            )}
          </div>
        }
      />
      {section && (
        <nav className="tab-row" aria-label={section.label}>
          {section.links.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab ${tab.id === id ? 'selected' : ''}`}
              aria-current={tab.id === id ? 'page' : undefined}
              onClick={() => go(`/${tab.id}`)}
            >
              {tab.name}
            </button>
          ))}
        </nav>
      )}
      <section className="card registry-card">
        <div className="toolbar">
          <SearchInput
            label={supportsSearch ? 'Поиск поставщика' : 'Поиск на текущей странице'}
            value={search}
            onChange={setSearch}
            placeholder={supportsSearch ? 'Поиск по названию' : 'Поиск на текущей странице'}
          />
          <span className="muted toolbar-hint">
            {supportsSearch ? 'По всему реестру' : 'По текущей странице'}
          </span>
        </div>
        <ErrorBanner error={error} onRetry={() => setVersion((v) => v + 1)} />{' '}
        {busy ? (
          <Loading />
        ) : (
          !error && (
            <>
              <DataTable
                columns={resource.columns}
                rows={visible}
                onRow={resource.detail ? (row) => go(`/${id}/${row.id}`) : undefined}
                renderRecord={
                  resource.detail
                    ? (row, name) => (
                        <AppLink go={go} to={`/${id}/${row.id}`} className="record-link">
                          <span>{name}</span> <Icon name="arrow" size={14} />
                        </AppLink>
                      )
                    : undefined
                }
                renderAction={
                  id === 'status-requests' && can('PROCUREMENT_MANAGER')
                    ? (row) =>
                        row.state === 'PENDING' &&
                        canDecide(row.requestedById, current?.user.id, true) ? (
                          <SecondaryButton onClick={() => setReview(row)}>
                            Рассмотреть
                          </SecondaryButton>
                        ) : null
                    : undefined
                }
                emptyText={
                  query
                    ? supportsSearch
                      ? 'По вашему запросу ничего не найдено.'
                      : 'На этой странице совпадений нет.'
                    : 'Создайте первую запись или обновите страницу.'
                }
              />
              <Pager
                page={page}
                totalPages={data?.totalPages || 0}
                totalElements={data?.totalElements || 0}
                onChange={setPage}
              />
            </>
          )
        )}
      </section>
      {id === 'ratings' && (
        <p className="muted note">
          Предварительные рейтинги и записи с недостаточными данными не считаются опубликованными
          оценками.
        </p>
      )}
      {id === 'status-requests' && can('PROCUREMENT_MANAGER') && (
        <p className="muted note">
          Для принятия решения откройте ожидающую заявку другого сотрудника.
        </p>
      )}
      {review && reviewApprove === null && (
        <Dialog title="Рассмотрение заявки" onClose={() => setReview(null)}>
          <p className="muted">
            Запрошенный статус: {label(review.toStatus)}. Основание: {String(review.reason || '—')}
          </p>
          <div className="row wrap">
            <SecondaryButton onClick={() => setReview(null)}>Отмена</SecondaryButton>
            <SecondaryButton onClick={() => setReviewApprove(false)}>Отклонить</SecondaryButton>
            <PrimaryButton onClick={() => setReviewApprove(true)}>Согласовать</PrimaryButton>
          </div>
        </Dialog>
      )}
      {review && reviewApprove !== null && (
        <ConfirmForm
          title={reviewApprove ? 'Согласовать смену статуса' : 'Отклонить заявку'}
          requireComment={!reviewApprove}
          onClose={() => {
            setReview(null);
            setReviewApprove(null);
          }}
          onSubmit={async (comment) => {
            await api.post(`/suppliers/status-requests/${review.id}/decision`, {
              approve: reviewApprove,
              comment,
            });
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
