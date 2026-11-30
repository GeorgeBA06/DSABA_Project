package by.bsuir.supplier.service.query;

import by.bsuir.supplier.dto.PageResponse;
import by.bsuir.supplier.dto.analytics.OperationsSummary;
import by.bsuir.supplier.dto.analytics.WorkItem;
import by.bsuir.supplier.entity.enums.OrderState;
import by.bsuir.supplier.entity.enums.RoleCode;
import by.bsuir.supplier.repository.auth.UserRoleAssignmentRepository;
import by.bsuir.supplier.service.auth.ActorAccess;
import by.bsuir.supplier.service.common.BusinessException;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class OperationsQueries {
    private static final ZoneId MINSK = ZoneId.of("Europe/Minsk");
    private static final Set<String> KINDS =
            Set.of(
                    "SUPPLIERS",
                    "ORDERS",
                    "OVERDUE",
                    "CLAIMS",
                    "UNINSPECTED",
                    "PENDING",
                    "DELIVERIES",
                    "ACCEPTANCES");

    private static final RowMapper<WorkItem> ITEM =
            (rs, row) ->
                    new WorkItem(
                            rs.getObject("id", UUID.class),
                            rs.getObject("order_id", UUID.class),
                            rs.getString("type"),
                            rs.getString("title"),
                            rs.getString("supplier"),
                            rs.getString("state"),
                            rs.getObject("due_on", LocalDate.class),
                            rs.getBigDecimal("remaining"),
                            rs.getString("unit"),
                            rs.getObject("days_late", Integer.class),
                            rs.getBoolean("can_decide"));

    private final ActorAccess access;
    private final UserRoleAssignmentRepository roles;
    private final JdbcTemplate jdbc;

    public OperationsQueries(
            ActorAccess access, UserRoleAssignmentRepository roles, JdbcTemplate jdbc) {
        this.access = access;
        this.roles = roles;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public OperationsSummary summary(UUID actorId, UUID supplierId) {
        boolean manager = authorize(actorId);
        Instant now = Instant.now();
        LocalDate today = now.atZone(MINSK).toLocalDate();
        Map<String, Long> counts = new LinkedHashMap<>();
        Map<String, Long> states = new LinkedHashMap<>();
        Map<String, Long> pending = new LinkedHashMap<>();
        for (OrderState state : OrderState.values()) {
            states.put(state.name(), 0L);
        }
        jdbc.query(
                OperationsSql.WORK
                        + """
                select kind, state, type, count(*) as total from work
                        where kind not in ('DELIVERIES', 'ACCEPTANCES') group by kind, state, type
                order by kind, type, state
                """,
                (rs, row) -> {
                    String kind = rs.getString("kind");
                    long count = rs.getLong("total");
                    counts.merge(kind, count, Long::sum);
                    if (kind.equals("ORDERS")) {
                        states.put(rs.getString("state"), count);
                    } else if (kind.equals("PENDING")) {
                        pending.put(rs.getString("type"), count);
                    }
                    return kind;
                },
                supplierId,
                today,
                actorId,
                manager);
        var urgent =
                jdbc.query(
                        OperationsSql.WORK
                                + """
                select * from work where kind = 'OVERDUE'
                order by days_late desc, id limit 8
                """,
                        ITEM,
                        supplierId,
                        today,
                        actorId,
                        manager);
        return new OperationsSummary(
                today,
                now,
                counts.getOrDefault("SUPPLIERS", 0L),
                states.getOrDefault("APPROVED", 0L) + states.getOrDefault("IN_PROGRESS", 0L),
                counts.getOrDefault("OVERDUE", 0L),
                counts.getOrDefault("CLAIMS", 0L),
                counts.getOrDefault("PENDING", 0L),
                counts.getOrDefault("UNINSPECTED", 0L),
                states,
                pending,
                urgent);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<WorkItem> work(
            UUID actorId, UUID supplierId, String kind, String filter, int page) {
        boolean manager = authorize(actorId);
        if (!KINDS.contains(kind)
                || page < 0
                || (filter.isBlank()
                        && (kind.equals("DELIVERIES") || kind.equals("ACCEPTANCES")))) {
            throw new BusinessException("Недопустимые параметры списка");
        }
        LocalDate today = LocalDate.now(MINSK);
        // Filter is a state, a pending document type, or the parent ID for linked facts.
        String sql =
                OperationsSql.WORK
                        + """
                select * from work where kind = ?
                and (cast(? as text) is null or
                     case when kind = 'PENDING' then type
                                 when kind in ('DELIVERIES', 'ACCEPTANCES') then cast(parent_id as text)
                                 when ? = 'RUNNING'
                          and state in ('APPROVED', 'IN_PROGRESS') then 'RUNNING' else state end = ?)
                """;
        String selected = filter.isBlank() ? null : filter;
        long count =
                jdbc.queryForObject(
                        "select count(*) from (" + sql + ") matches",
                        Long.class,
                        supplierId,
                        today,
                        actorId,
                        manager,
                        kind,
                        selected,
                        selected,
                        selected);
        int size = 20;
        var items =
                jdbc.query(
                        sql
                                + """
                order by days_late desc nulls last, title, id limit ? offset ?
                """,
                        ITEM,
                        supplierId,
                        today,
                        actorId,
                        manager,
                        kind,
                        selected,
                        selected,
                        selected,
                        size,
                        (long) page * size);
        return new PageResponse<>(items, count, (int) ((count + size - 1) / size), page, size);
    }

    private boolean authorize(UUID actorId) {
        access.requireRole(actorId, RoleCode.PROCUREMENT_SPECIALIST, RoleCode.PROCUREMENT_MANAGER);
        return roles.findByUser_IdAndRevokedAtIsNull(actorId).stream()
                .anyMatch(role -> role.getRoleCode() == RoleCode.PROCUREMENT_MANAGER);
    }
}
