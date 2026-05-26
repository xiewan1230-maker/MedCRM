'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  CalendarPlus,
  ClipboardList,
  DoorOpen,
  Stethoscope,
  Users,
} from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link } from '@/i18n/routing';
import {
  useReceptionDashboard,
  type ReceptionAppointment,
} from '@/modules/reception/hooks/use-reception-dashboard';
import { useRoomUtilization } from '@/modules/smart-scheduling/hooks/use-scheduling';
import { getRealtimeSocket } from '@/shared/realtime/socket';
import { BootstrapPayload } from '@/shared/types/bootstrap';
import { SkeletonCard, SkeletonTable } from '@/shared/ui/skeleton';
import { formatVisitTime, statusLabel, statusTone } from '@/shared/ui/status';

type DoctorLoad = {
  name: string;
  total: number;
  active: number;
  completed: number;
};

type TimeGroupKey = 'morning' | 'afternoon' | 'evening';

type TimeGroup = {
  key: TimeGroupKey;
  label: string;
  hint: string;
  items: ReceptionAppointment[];
};

function sortedAppointments(columns: Record<string, ReceptionAppointment[]>) {
  return Object.values(columns)
    .flat()
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
}

function doctorLoads(appointments: ReceptionAppointment[]): DoctorLoad[] {
  const loads = new Map<string, DoctorLoad>();

  appointments.forEach((appointment) => {
    const name = appointment.doctorName ?? 'Врач не назначен';
    const current = loads.get(name) ?? { name, total: 0, active: 0, completed: 0 };
    current.total += 1;
    if (['CHECKED_IN', 'IN_PROGRESS'].includes(appointment.status)) current.active += 1;
    if (appointment.status === 'COMPLETED') current.completed += 1;
    loads.set(name, current);
  });

  return Array.from(loads.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);
}

function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function groupByTime(appointments: ReceptionAppointment[]): TimeGroup[] {
  const groups: Record<TimeGroupKey, ReceptionAppointment[]> = {
    morning: [],
    afternoon: [],
    evening: [],
  };

  appointments.forEach((appointment) => {
    const hour = new Date(appointment.startAt).getHours();
    if (hour < 12) groups.morning.push(appointment);
    else if (hour < 17) groups.afternoon.push(appointment);
    else groups.evening.push(appointment);
  });

  return (
    [
      { key: 'morning' as const, label: 'Утро', hint: 'до 12:00' },
      { key: 'afternoon' as const, label: 'День', hint: '12:00–17:00' },
      { key: 'evening' as const, label: 'Вечер', hint: 'после 17:00' },
    ] as const
  )
    .map(({ key, label, hint }) => ({ key, label, hint, items: groups[key] }))
    .filter((group) => group.items.length > 0);
}

export function DashboardView({ bootstrap }: { bootstrap: BootstrapPayload }) {
  const branchId = bootstrap.branches[0]?.id;
  const queryClient = useQueryClient();
  const todayStr = new Date().toISOString().slice(0, 10);
  const dashboard = useReceptionDashboard(branchId);
  const utilization = useRoomUtilization(branchId, todayStr, todayStr);

  useEffect(() => {
    if (!branchId) return;
    const socket = getRealtimeSocket();
    socket.emit('dashboard.subscribe', { branchId });

    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['reception-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['room-utilization'] });
    };

    socket.on('appointment.created', refresh);
    socket.on('appointment.updated', refresh);
    socket.on('appointment.checked_in', refresh);
    socket.on('dashboard.updated', refresh);

    return () => {
      socket.off('appointment.created', refresh);
      socket.off('appointment.updated', refresh);
      socket.off('appointment.checked_in', refresh);
      socket.off('dashboard.updated', refresh);
    };
  }, [branchId, queryClient]);

  const appointmentsAll = useMemo(() => {
    if (!dashboard.data) return [];
    return sortedAppointments(dashboard.data.columns);
  }, [dashboard.data]);

  if (dashboard.isLoading || utilization.isLoading) {
    return (
      <div className="section-gap">
        <section className="hero-metrics">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonCard key={index} />
          ))}
        </section>
        <div className="section-gap">
          <SkeletonTable rows={6} />
        </div>
      </div>
    );
  }

  if (dashboard.error || !dashboard.data) {
    return (
      <div className="content-panel error">Не удалось загрузить данные операционной панели</div>
    );
  }

  const { counters, queue } = dashboard.data;
  const groupedVisits = groupByTime(appointmentsAll).map((group) => ({
    ...group,
    items: group.items.slice(0, 6),
  }));
  const doctors = doctorLoads(appointmentsAll);
  const rooms = utilization.data ?? [];
  const sortedRooms = [...rooms]
    .sort((a, b) => b.utilizationPercent - a.utilizationPercent)
    .slice(0, 5);
  const averageRoomLoad = rooms.length
    ? Math.round(rooms.reduce((sum, room) => sum + room.utilizationPercent, 0) / rooms.length)
    : 0;
  const completionShare = counters.total
    ? Math.round((counters.completed / counters.total) * 100)
    : 0;
  const waitingShare = counters.total ? Math.round((counters.checkedIn / counters.total) * 100) : 0;
  const inProgressShare = counters.total
    ? Math.round((counters.inProgress / counters.total) * 100)
    : 0;
  const paymentShare = counters.total
    ? Math.round((counters.completedPendingPayment / counters.total) * 100)
    : 0;

  const heroMetrics = [
    {
      label: 'Записи сегодня',
      value: counters.total,
      hint: `${counters.waiting} в плане`,
      share: 100,
      tone: 'brand' as const,
      href: '/schedule',
    },
    {
      label: 'Ожидают',
      value: counters.checkedIn,
      hint: `${queue.length} в очереди`,
      share: waitingShare,
      tone: 'info' as const,
      href: '/reception',
    },
    {
      label: 'На приёме',
      value: counters.inProgress,
      hint: 'у врача сейчас',
      share: inProgressShare,
      tone: 'success' as const,
      href: '/reception',
    },
    {
      label: 'К оплате',
      value: counters.completedPendingPayment,
      hint: 'ждут кассу',
      share: paymentShare,
      tone: 'warning' as const,
      href: '/reception',
    },
  ];

  const secondaryMetrics = [
    {
      label: 'Завершено',
      value: counters.completed,
      hint: 'визитов закрыто',
      share: completionShare,
      href: '/patients',
    },
    {
      label: 'Отмены',
      value: counters.cancelled + counters.noShow,
      hint: `${counters.noShow} не пришли`,
      share: counters.total
        ? Math.round(((counters.cancelled + counters.noShow) / counters.total) * 100)
        : 0,
      href: '/schedule',
    },
    {
      label: 'Загрузка кабинетов',
      value: `${averageRoomLoad}%`,
      hint: `${rooms.length} в работе`,
      share: averageRoomLoad,
      href: '/schedule',
    },
  ];

  const attentionItems = [
    counters.completedPendingPayment > 0
      ? {
          label: 'Ждут оплату',
          value: counters.completedPendingPayment,
          href: '/reception',
          tone: 'warning' as const,
        }
      : null,
    counters.noShow > 0
      ? {
          label: 'Не пришли',
          value: counters.noShow,
          href: '/schedule',
          tone: 'danger' as const,
        }
      : null,
    queue.length > 5
      ? {
          label: 'Очередь длиннее обычного',
          value: queue.length,
          href: '/reception',
          tone: 'info' as const,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <>
      <div className="page-header">
        <div>
          <span className="eyebrow">Операционный день</span>
          <h1>Операционная</h1>
          <p>
            Единый экран смены: записи, очередь, врачи, кабинеты и точки внимания администратора.
          </p>
        </div>
        <div className="page-actions">
          <Link className="secondary-button" href="/reception">
            <ClipboardList size={18} />
            Очередь
          </Link>
          <Link className="button" href="/schedule">
            <CalendarPlus size={18} />
            Записать
          </Link>
        </div>
      </div>

      <section className="hero-metrics" aria-label="Ключевые показатели смены">
        {heroMetrics.map((metric) => (
          <Link className={`hero-metric tone-${metric.tone}`} href={metric.href} key={metric.label}>
            <span className="hero-metric-label">{metric.label}</span>
            <strong className="hero-metric-value">{metric.value}</strong>
            <span className="hero-metric-hint">{metric.hint}</span>
            <div className="hero-metric-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(metric.share, 4)}%` }} />
            </div>
          </Link>
        ))}
      </section>

      <section className="metrics-secondary" aria-label="Дополнительные показатели">
        {secondaryMetrics.map((metric) => (
          <Link className="metric-tile" href={metric.href} key={metric.label}>
            <div>
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
            </div>
            <small>{metric.hint}</small>
          </Link>
        ))}
      </section>

      {attentionItems.length > 0 && (
        <section className="attention-panel" aria-label="Точки внимания">
          <div className="attention-panel-head">
            <AlertCircle size={18} />
            <div>
              <strong>Точки внимания</strong>
              <span>Что требует действия администратора прямо сейчас</span>
            </div>
          </div>
          <div className="attention-list">
            {attentionItems.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className={`attention-item tone-${item.tone}`}
              >
                <strong>{item.value}</strong>
                <span>{item.label}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="dashboard-main-grid">
        <section className="content-panel">
          <div className="panel-header">
            <div>
              <h2>Ближайшие записи</h2>
              <p className="muted">Пациенты и задачи, которые формируют текущую смену.</p>
            </div>
            <span className="realtime-pill">
              <span className="dot" />
              Live
            </span>
          </div>

          {groupedVisits.length ? (
            <div className="time-groups">
              {groupedVisits.map((group) => (
                <div className="time-group" key={group.key}>
                  <div className="time-group-head">
                    <strong>{group.label}</strong>
                    <span>{group.hint}</span>
                    <span className="time-group-count">{group.items.length}</span>
                  </div>
                  <div className="operations-list">
                    {group.items.map((appointment) => (
                      <article className="operations-row" key={appointment.id}>
                        <div className="operations-time">
                          {formatVisitTime(appointment.startAt)}
                        </div>
                        <div>
                          <strong>{appointment.patientName}</strong>
                          <span>{appointment.patientCode}</span>
                        </div>
                        <div>
                          <strong>
                            {appointment.service?.name ?? appointment.appointmentType ?? 'Приём'}
                          </strong>
                          <span>{appointment.roomName ?? 'Кабинет не назначен'}</span>
                        </div>
                        <div>
                          <strong>{appointment.doctorName ?? 'Врач не назначен'}</strong>
                          <span>{appointment.phone ?? 'Телефон не указан'}</span>
                        </div>
                        <span className={`status-badge status-${statusTone(appointment.status)}`}>
                          {statusLabel(appointment.status)}
                        </span>
                      </article>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <div>
                <strong>На сегодня записей нет</strong>
                <span>Создайте первую запись или измените фильтр филиала.</span>
              </div>
            </div>
          )}
        </section>

        <div className="side-stack">
          <section className="content-panel">
            <div className="panel-header">
              <div>
                <h2>Врачи сегодня</h2>
                <p className="muted">Загрузка и прогресс приёмов.</p>
              </div>
              <Stethoscope size={18} className="muted" />
            </div>
            {doctors.length ? (
              <div className="doctor-load-list">
                {doctors.map((doctor) => {
                  const progress = doctor.total
                    ? Math.round((doctor.completed / doctor.total) * 100)
                    : 0;
                  return (
                    <article className="doctor-load-card" key={doctor.name}>
                      <span className="avatar">{initials(doctor.name)}</span>
                      <div>
                        <strong>{doctor.name}</strong>
                        <span>
                          {doctor.active} активных · {doctor.completed} завершено
                        </span>
                        <div className="progress-line" aria-hidden="true">
                          <span style={{ width: `${progress}%` }} />
                        </div>
                      </div>
                      <div className="doctor-load-numbers">
                        <strong>{doctor.total}</strong>
                        <small>{progress}%</small>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">
                <div>
                  <strong>Нет назначений</strong>
                  <span>Врачи появятся после создания записей.</span>
                </div>
              </div>
            )}
          </section>

          <section className="content-panel">
            <div className="panel-header">
              <div>
                <h2>Кабинеты</h2>
                <p className="muted">Загрузка и активность смены.</p>
              </div>
              <DoorOpen size={18} className="muted" />
            </div>
            {sortedRooms.length ? (
              <div className="room-usage-list">
                {sortedRooms.map((room) => (
                  <div className="room-usage" key={room.roomId}>
                    <div className="room-usage-meta">
                      <strong>{room.roomName}</strong>
                      <span>{room.utilizationPercent}%</span>
                    </div>
                    <div className="room-usage-track" aria-hidden="true">
                      <span style={{ width: `${Math.min(room.utilizationPercent, 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <div>
                  <strong>Нет данных</strong>
                  <span>Кабинеты появятся после первых записей.</span>
                </div>
              </div>
            )}
            <div className="shift-meta">
              <div className="compact-stat">
                <span>В очереди</span>
                <strong>{queue.length}</strong>
              </div>
              <div className="compact-stat">
                <span>Активные модули</span>
                <strong>{bootstrap.enabledModules.length}</strong>
              </div>
              <div className="compact-stat">
                <span>
                  <Activity size={12} aria-hidden="true" />
                  &nbsp;Права роли
                </span>
                <strong>{bootstrap.permissions.length}</strong>
              </div>
              <div className="compact-stat">
                <span>
                  <Users size={12} aria-hidden="true" />
                  &nbsp;Сегодня врачей
                </span>
                <strong>{doctors.length}</strong>
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
