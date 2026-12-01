import { BUSINESS_ROLES, useAuth } from '../core/auth';
import { Icon, PageHeading, SecondaryButton } from '../ui/Shared';
import { BusinessDashboard } from './BusinessDashboard';
import { ReadState, useRead } from './analytics/shared';

interface AdminDashboard {
  users: number;
}
export function Dashboard({ go }: { go: (route: string) => void }) {
  const { can, current } = useAuth();
  const isBusiness = can(...BUSINESS_ROLES);
  const isAdmin = can('ADMINISTRATOR');
  const admin = useRead<AdminDashboard>(isAdmin ? '/admin/dashboard' : null);
  function refresh() {
    admin.retry();
  }
  return (
    <>
      {isBusiness ? (
        <BusinessDashboard go={go} onRefresh={refresh} />
      ) : (
        <PageHeading
          title="Главная"
          subtitle={`Здравствуйте, ${current?.user.displayName || 'сотрудник'}. Краткий обзор доступных данных.`}
          action={
            <SecondaryButton onClick={refresh}>
              <Icon name="refresh" size={16} /> Обновить
            </SecondaryButton>
          }
        />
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
