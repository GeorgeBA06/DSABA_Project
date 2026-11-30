import { useState } from 'react';
import { BUSINESS_ROLES, useAuth } from '../core/auth';
import { Icon, PageHeading, SecondaryButton } from '../ui/Shared';
import { OperationalDashboard } from './analytics/Operations';
import { ReadState, useRead } from './analytics/shared';

interface AdminDashboard {
  users: number;
}
export function Dashboard({ go }: { go: (route: string) => void }) {
  const { can, current } = useAuth();
  const isBusiness = can(...BUSINESS_ROLES);
  const isAdmin = can('ADMINISTRATOR');
  const [version, setVersion] = useState(0);
  const admin = useRead<AdminDashboard>(isAdmin ? '/admin/dashboard' : null);
  function refresh() {
    setVersion((v) => v + 1);
    admin.retry();
  }
  return (
    <>
      <PageHeading
        title="Главная"
        subtitle={`Здравствуйте, ${current?.user.displayName || 'сотрудник'}. Краткий обзор доступных данных.`}
        action={
          <SecondaryButton onClick={refresh}>
            <Icon name="refresh" size={16} /> Обновить
          </SecondaryButton>
        }
      />
      {isBusiness && (
        <>
          <OperationalDashboard go={go} key={version} />
          <section className="card quick-actions">
            <h2>Быстрые действия</h2>
            <div className="row wrap">
              <SecondaryButton onClick={() => go('/suppliers/new')}>
                Новый поставщик
              </SecondaryButton>
              <SecondaryButton onClick={() => go('/orders/new')}>Создать заказ</SecondaryButton>
              <SecondaryButton onClick={() => go('/reports')}>Отчёт поставщиков</SecondaryButton>
              <SecondaryButton onClick={() => go('/analytics')}>Открыть аналитику</SecondaryButton>
            </div>
          </section>
        </>
      )}
      {isAdmin &&
        (admin.data ? (
          <section className="card admin-summary">
            <div className="section-title">
              <h2>Администрирование</h2>
            </div>
            <div className="kpi-inline">
              <Icon name="users" size={26} />
              <div>
                <strong>{admin.data.users}</strong>
                <span className="muted">Учётных записей</span>
              </div>
            </div>
            <SecondaryButton onClick={() => go('/users')}>
              Управление пользователями
            </SecondaryButton>
          </section>
        ) : (
          <ReadState read={admin} />
        ))}
    </>
  );
}
